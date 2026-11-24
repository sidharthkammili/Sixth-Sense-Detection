import argparse
import glob
import json
import math
import os
from typing import List, Dict
import numpy as np
import torch
from torch.utils.data import Dataset, DataLoader

from ml_fusion import (
    MultiClusterRoomNet,
    build_ground_truth_grids,
    compute_multitask_loss,
    MAX_HUSKY_BOXES,
    MAX_RADAR_TARGETS,
    MAX_RADAR_RANGE_M,
    GAUSSIAN_SIGMA_M,
)


class IsaacSimRoomDataset(Dataset):
    """
    Lazy-loading JSONL dataset for Isaac Sim room episodes.
    Expects room centers (center_world_x / center_world_y, with fallback to
    origin_world_x / origin_world_y), sensor poses, and ground-truth human positions
    in building-centered meters, translating them into room-centered meters for training.
    """

    def __init__(self, jsonl_files: List[str]):
        self.frame_strings: List[str] = []
        for filepath in jsonl_files:
            with open(filepath, "r", encoding="utf-8") as f:
                for line in f:
                    line = line.strip()
                    if line:
                        self.frame_strings.append(line)

    def __len__(self) -> int:
        return len(self.frame_strings)

    def __getitem__(self, idx: int) -> Dict:
        frame = json.loads(self.frame_strings[idx])

        room_cfg = frame.get("room", {})
        width_x = float(room_cfg.get("width_x", 6.0))
        length_y = float(room_cfg.get("length_y", 6.0))
        res = float(room_cfg.get("resolution", 0.25))

        # Room center in building-centered meters
        center_x = float(
            room_cfg.get("center_world_x", room_cfg.get("origin_world_x", 0.0))
        )
        center_y = float(
            room_cfg.get("center_world_y", room_cfg.get("origin_world_y", 0.0))
        )

        clusters = frame.get("clusters", [])
        N = max(1, len(clusters))

        thermal_list, husky_list, mmwave_list, pose_list, awake_list = [], [], [], [], []

        for c in clusters:
            is_awake = bool(c.get("awake", False))
            awake_list.append(is_awake)

            readings = c.get("readings", c)

            t_raw = readings.get("thermal", [])
            if isinstance(t_raw, dict):
                t_raw = t_raw.get("values", t_raw.get("pixels_c", []))

            if len(t_raw) == 768 and is_awake:
                t_arr = np.nan_to_num(np.array(t_raw, dtype=np.float32), nan=22.0)
                t_grid = (t_arr.reshape(1, 24, 32) - 20.0) / 20.0
            else:
                t_grid = np.zeros((1, 24, 32), dtype=np.float32)
            thermal_list.append(t_grid)

            boxes = readings.get("husky", {}).get("boxes", []) if is_awake else []
            h_tensor = np.zeros((MAX_HUSKY_BOXES, 5), dtype=np.float32)
            for i, b in enumerate(boxes[:MAX_HUSKY_BOXES]):
                x = float(b.get("x", b.get("xCenter", 160.0))) / 320.0
                y = float(b.get("y", b.get("yCenter", 120.0))) / 240.0
                w = float(b.get("w", b.get("width", 0.0))) / 320.0
                h = float(b.get("h", b.get("height", 0.0))) / 240.0
                h_tensor[i] = [x, y, w, h, 1.0]
            husky_list.append(h_tensor)

            mm = readings.get("mmwave", {}) if is_awake else {}
            r_val = float(mm.get("range_m", mm.get("range", 0.0))) / MAX_RADAR_RANGE_M
            m_vec = np.array(
                [
                    1.0 if mm.get("motion", False) else 0.0,
                    np.clip(r_val, 0.0, 1.0),
                    np.clip(float(mm.get("energy", 0.0)) / 1000.0, 0.0, 1.0),
                    np.clip(float(mm.get("targets", 0.0)) / MAX_RADAR_TARGETS, 0.0, 1.0),
                ],
                dtype=np.float32,
            )
            mmwave_list.append(m_vec)

            pose_cfg = c.get("pose", {})
            raw_x = float(pose_cfg.get("x_offset", 0.0))
            raw_y = float(pose_cfg.get("y_offset", 0.0))

            # Translate building-frame sensor coordinates into room-centered meters
            # unless explicitly tagged as already room-local
            if pose_cfg.get("frame", "building") == "room_local":
                local_x, local_y = raw_x, raw_y
            else:
                local_x = raw_x - center_x
                local_y = raw_y - center_y

            yaw_rad = math.radians(float(pose_cfg.get("yaw_deg", 0.0)))
            pitch_rad = math.radians(float(pose_cfg.get("pitch_deg", 0.0)))
            p_vec = np.array(
                [
                    local_x / 10.0,
                    local_y / 10.0,
                    float(pose_cfg.get("z_offset", 1.5)) / 3.0,
                    math.sin(yaw_rad),
                    math.cos(yaw_rad),
                    math.sin(pitch_rad),
                    math.cos(pitch_rad),
                    float(pose_cfg.get("mlx_fov_h", 110.0)) / 180.0,
                    float(pose_cfg.get("husky_fov_h", 60.0)) / 180.0,
                ],
                dtype=np.float32,
            )
            pose_list.append(p_vec)

        gt_occ, gt_temp, gt_density, gt_count = build_ground_truth_grids(
            frame.get("ground_truth", {}),
            width_x=width_x,
            length_y=length_y,
            res=res,
            sigma=GAUSSIAN_SIGMA_M,
            origin_x=center_x,
            origin_y=center_y,
        )

        return {
            "num_clusters": N,
            "thermal": torch.tensor(np.array(thermal_list)),
            "husky": torch.tensor(np.array(husky_list)),
            "mmwave": torch.tensor(np.array(mmwave_list)),
            "pose": torch.tensor(np.array(pose_list)),
            "awake_mask": torch.tensor(np.array(awake_list, dtype=bool)),
            "gt_occ": gt_occ,
            "gt_temp": gt_temp,
            "gt_density": gt_density,
            "gt_count": gt_count,
            "grid_h": gt_occ.shape[0],
            "grid_w": gt_occ.shape[1],
            "resolution": res,
        }


def pad_cluster_collate(batch: List[Dict]) -> Dict[str, torch.Tensor]:
    """
    Collate variable cluster counts and variable room grid sizes.
    Smaller room grids are CENTER-PADDED into (max_h, max_w) so every room's
    (0, 0) center stays aligned with MultiClusterRoomNet._build_dynamic_grid.
    """
    B = len(batch)
    max_N = max(item["num_clusters"] for item in batch)
    max_h = max(item["grid_h"] for item in batch)
    max_w = max(item["grid_w"] for item in batch)

    thermal_b = torch.zeros((B, max_N, 1, 24, 32), dtype=torch.float32)
    husky_b = torch.zeros((B, max_N, MAX_HUSKY_BOXES, 5), dtype=torch.float32)
    mmwave_b = torch.zeros((B, max_N, 4), dtype=torch.float32)
    pose_b = torch.zeros((B, max_N, 9), dtype=torch.float32)
    awake_b = torch.zeros((B, max_N), dtype=torch.bool)

    gt_occ_b = torch.zeros((B, max_h, max_w), dtype=torch.float32)
    gt_temp_b = torch.full((B, max_h, max_w), 24.0, dtype=torch.float32)
    gt_density_b = torch.zeros((B, max_h, max_w), dtype=torch.float32)

    for i, item in enumerate(batch):
        n = item["num_clusters"]
        thermal_b[i, :n] = item["thermal"]
        husky_b[i, :n] = item["husky"]
        mmwave_b[i, :n] = item["mmwave"]
        pose_b[i, :n] = item["pose"]
        awake_b[i, :n] = item["awake_mask"]

        h, w = item["grid_h"], item["grid_w"]
        pad_y = (max_h - h) // 2
        pad_x = (max_w - w) // 2
        gt_occ_b[i, pad_y : pad_y + h, pad_x : pad_x + w] = item["gt_occ"]
        gt_temp_b[i, pad_y : pad_y + h, pad_x : pad_x + w] = item["gt_temp"]
        gt_density_b[i, pad_y : pad_y + h, pad_x : pad_x + w] = item["gt_density"]

    return {
        "thermal": thermal_b,
        "husky": husky_b,
        "mmwave": mmwave_b,
        "pose": pose_b,
        "awake_mask": awake_b,
        "gt_occ": gt_occ_b,
        "gt_temp": gt_temp_b,
        "gt_density": gt_density_b,
        "gt_count": torch.stack([item["gt_count"] for item in batch]),
        "grid_h": max_h,
        "grid_w": max_w,
        "resolution": batch[0]["resolution"],
    }


def train(args):
    jsonl_files = sorted(glob.glob(os.path.join(args.data_dir, "*.jsonl")))
    if not jsonl_files:
        print(f"[Train] No .jsonl files found in '{args.data_dir}'.")
        return

    if args.episodes > 0:
        jsonl_files = jsonl_files[: args.episodes]
        print(f"[Train] Running with {len(jsonl_files)} episodes.")

    split_idx = max(1, int(len(jsonl_files) * 0.8))
    train_files = jsonl_files[:split_idx]
    val_files = jsonl_files[split_idx:] if len(jsonl_files) > 1 else jsonl_files

    train_ds = IsaacSimRoomDataset(train_files)
    val_ds = IsaacSimRoomDataset(val_files)

    train_loader = DataLoader(
        train_ds,
        batch_size=args.batch_size,
        shuffle=True,
        collate_fn=pad_cluster_collate,
        num_workers=4,
        pin_memory=True,
    )
    val_loader = DataLoader(
        val_ds,
        batch_size=args.batch_size,
        shuffle=False,
        collate_fn=pad_cluster_collate,
        num_workers=4,
        pin_memory=True,
    )

    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    model = MultiClusterRoomNet(embed_dim=128, num_heads=4).to(device)
    optimizer = torch.optim.AdamW(model.parameters(), lr=args.lr, weight_decay=1e-4)
    scheduler = torch.optim.lr_scheduler.ReduceLROnPlateau(
        optimizer, mode="min", factor=0.5, patience=4
    )

    best_val_loss = float("inf")

    for epoch in range(1, args.epochs + 1):
        model.train()
        train_loss_total = 0.0
        for batch in train_loader:
            optimizer.zero_grad()
            outputs = model(
                thermal=batch["thermal"].to(device),
                husky=batch["husky"].to(device),
                mmwave=batch["mmwave"].to(device),
                pose=batch["pose"].to(device),
                awake_mask=batch["awake_mask"].to(device),
                grid_h=batch["grid_h"],
                grid_w=batch["grid_w"],
                resolution=batch["resolution"],
            )
            loss = compute_multitask_loss(
                outputs,
                batch["gt_occ"].to(device),
                batch["gt_temp"].to(device),
                batch["gt_density"].to(device),
                batch["gt_count"].to(device),
            )
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), max_norm=2.0)
            optimizer.step()
            train_loss_total += loss.item()

        avg_train_loss = train_loss_total / max(1, len(train_loader))

        model.eval()
        val_loss_total = 0.0
        exact_count_matches = 0
        total_val_frames = 0

        with torch.no_grad():
            for batch in val_loader:
                outputs = model(
                    thermal=batch["thermal"].to(device),
                    husky=batch["husky"].to(device),
                    mmwave=batch["mmwave"].to(device),
                    pose=batch["pose"].to(device),
                    awake_mask=batch["awake_mask"].to(device),
                    grid_h=batch["grid_h"],
                    grid_w=batch["grid_w"],
                    resolution=batch["resolution"],
                )
                v_loss = compute_multitask_loss(
                    outputs,
                    batch["gt_occ"].to(device),
                    batch["gt_temp"].to(device),
                    batch["gt_density"].to(device),
                    batch["gt_count"].to(device),
                )
                val_loss_total += v_loss.item()

                pred_discrete = torch.round(outputs["pred_count"].squeeze()).long().cpu()
                gt_discrete = torch.round(batch["gt_count"].squeeze()).long().cpu()
                exact_count_matches += (pred_discrete == gt_discrete).sum().item()
                total_val_frames += gt_discrete.numel()

        avg_val_loss = val_loss_total / max(1, len(val_loader))
        scheduler.step(avg_val_loss)

        acc_pct = (exact_count_matches / max(1, total_val_frames)) * 100.0
        print(
            f"Epoch [{epoch:02d}/{args.epochs}] | "
            f"Train Loss: {avg_train_loss:.4f} | "
            f"Val Loss: {avg_val_loss:.4f} | "
            f"Val Headcount Acc: {acc_pct:.1f}%"
        )

        if avg_val_loss < best_val_loss:
            best_val_loss = avg_val_loss
            torch.save(model.state_dict(), args.weights_out)
            print(f"  --> [Checkpoint] Saved new best model to '{args.weights_out}'")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--data_dir", type=str, default="dataset")
    parser.add_argument("--weights_out", type=str, default="best_fusion_weights.pth")
    parser.add_argument("--epochs", type=int, default=35)
    parser.add_argument("--batch_size", type=int, default=16)
    parser.add_argument("--lr", type=float, default=1e-3)
    parser.add_argument("--episodes", type=int, default=200, help="Number of episodes to train on")
    args = parser.parse_args()
    train(args)