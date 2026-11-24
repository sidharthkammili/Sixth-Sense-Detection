import math
import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F
from typing import Dict, Tuple
from models import Room, SensorCluster

MAX_HUSKY_BOXES = 10
MAX_RADAR_TARGETS = 10.0
MAX_RADAR_RANGE_M = 12.0
MAX_SENSOR_RADIUS_M = 10.0
GAUSSIAN_SIGMA_M = 0.22


def _is_physical_cluster(c: SensorCluster) -> bool:
    """Distinguish physical ESP32 hardware nodes from Isaac Sim virtual clusters."""
    cid = str(getattr(c, "cluster_id", "") or "").upper()
    return cid.startswith("ESP32") or cid.startswith("PHYS")


class ClusterEncoder(nn.Module):
    """Encodes per-cluster thermal, HuskyLens, mmWave, and room-local pose features."""

    def __init__(self, embed_dim: int = 128):
        super().__init__()
        self.thermal_branch = nn.Sequential(
            nn.Conv2d(in_channels=1, out_channels=16, kernel_size=3, padding=1),
            nn.BatchNorm2d(16),
            nn.ReLU(inplace=True),
            nn.MaxPool2d(kernel_size=2, stride=2),
            nn.Conv2d(in_channels=16, out_channels=32, kernel_size=3, padding=1),
            nn.BatchNorm2d(32),
            nn.ReLU(inplace=True),
            nn.AdaptiveAvgPool2d((3, 4)),
            nn.Flatten(),
            nn.Linear(384, 64),
            nn.ReLU(inplace=True),
        )
        self.husky_branch = nn.Sequential(
            nn.Linear(5, 32),
            nn.ReLU(inplace=True),
            nn.Linear(32, 32),
            nn.ReLU(inplace=True),
        )
        self.radar_branch = nn.Sequential(
            nn.Linear(4, 16),
            nn.ReLU(inplace=True),
            nn.Linear(16, 16),
            nn.ReLU(inplace=True),
        )
        self.pose_branch = nn.Sequential(
            nn.Linear(9, 32),
            nn.ReLU(inplace=True),
            nn.Linear(32, 32),
            nn.ReLU(inplace=True),
        )
        self.fusion_head = nn.Sequential(
            nn.Linear(144, embed_dim),
            nn.LayerNorm(embed_dim),
            nn.ReLU(inplace=True),
        )

    def forward(
        self,
        thermal: torch.Tensor,
        husky: torch.Tensor,
        mmwave: torch.Tensor,
        pose: torch.Tensor,
    ) -> torch.Tensor:
        B, N = thermal.shape[:2]

        t_out = self.thermal_branch(thermal.view(B * N, 1, 24, 32))

        h_flat = husky.view(B * N, MAX_HUSKY_BOXES, 5)
        valid_mask = h_flat[:, :, 4:5]
        h_all = self.husky_branch(h_flat)

        h_all = h_all.masked_fill(valid_mask == 0.0, -1e9)
        h_out = torch.max(h_all, dim=1)[0]
        h_out = torch.where(h_out == -1e9, torch.zeros_like(h_out), h_out)

        m_out = self.radar_branch(mmwave.view(B * N, 4))
        p_out = self.pose_branch(pose.view(B * N, 9))

        concat_features = torch.cat([t_out, h_out, m_out, p_out], dim=-1)
        cluster_embeddings = self.fusion_head(concat_features)
        return cluster_embeddings.view(B, N, -1)


class MultiClusterRoomNet(nn.Module):
    """
    Fuses arbitrary numbers of sensor clusters onto a dynamic 2D spatial grid
    centered at (0, 0) in room-local meters.
    """

    def __init__(self, embed_dim: int = 128, num_heads: int = 4):
        super().__init__()
        self.embed_dim = embed_dim
        self.num_heads = num_heads
        self.encoder = ClusterEncoder(embed_dim=embed_dim)
        self.grid_query_net = nn.Sequential(
            nn.Linear(4, 64),
            nn.ReLU(inplace=True),
            nn.Linear(64, embed_dim),
            nn.LayerNorm(embed_dim),
        )
        self.cross_attention = nn.MultiheadAttention(
            embed_dim=embed_dim,
            num_heads=num_heads,
            dropout=0.1,
            batch_first=True,
        )
        self.post_attn_norm = nn.LayerNorm(embed_dim)
        self.spatial_decoder = nn.Sequential(
            nn.Conv2d(embed_dim, 64, kernel_size=3, padding=1),
            nn.BatchNorm2d(64),
            nn.ReLU(inplace=True),
            nn.Conv2d(64, 32, kernel_size=3, padding=1),
            nn.BatchNorm2d(32),
            nn.ReLU(inplace=True),
            nn.Conv2d(32, 3, kernel_size=1),
        )

    def _build_dynamic_grid(
        self, B: int, H: int, W: int, res: float, device: torch.device
    ) -> Tuple[torch.Tensor, torch.Tensor]:
        half_h_m = (H * res) / 2.0
        half_w_m = (W * res) / 2.0

        ys_m = (torch.arange(H, device=device, dtype=torch.float32) + 0.5) * res - half_h_m
        xs_m = (torch.arange(W, device=device, dtype=torch.float32) + 0.5) * res - half_w_m
        gy_m, gx_m = torch.meshgrid(ys_m, xs_m, indexing="ij")

        gy_norm = gy_m / max(0.1, half_h_m)
        gx_norm = gx_m / max(0.1, half_w_m)

        cell_xy_m = torch.stack([gx_m, gy_m], dim=-1).view(1, H * W, 2).expand(B, -1, -1)
        query_in = torch.stack([gx_m / 10.0, gy_m / 10.0, gx_norm, gy_norm], dim=-1)
        query_in = query_in.view(1, H * W, 4).expand(B, -1, -1)
        return query_in, cell_xy_m

    def forward(
        self,
        thermal: torch.Tensor,
        husky: torch.Tensor,
        mmwave: torch.Tensor,
        pose: torch.Tensor,
        awake_mask: torch.Tensor,
        grid_h: int = 24,
        grid_w: int = 24,
        resolution: float = 0.25,
    ) -> Dict[str, torch.Tensor]:
        B, N = thermal.shape[:2]
        device = thermal.device

        cluster_kv = self.encoder(thermal, husky, mmwave, pose)
        query_in, cell_xy_m = self._build_dynamic_grid(B, grid_h, grid_w, resolution, device)
        grid_q = self.grid_query_net(query_in)

        cluster_xy_m = pose[:, :, 0:2] * 10.0
        sin_yaw = pose[:, :, 3]
        cos_yaw = pose[:, :, 4]

        cell_xy_expand = cell_xy_m.unsqueeze(3).expand(B, grid_h * grid_w, 2, N)
        cluster_xy_expand = cluster_xy_m.transpose(1, 2).unsqueeze(1).expand(B, grid_h * grid_w, 2, N)
        dx = cell_xy_expand[:, :, 0, :] - cluster_xy_expand[:, :, 0, :]
        dy = cell_xy_expand[:, :, 1, :] - cluster_xy_expand[:, :, 1, :]
        dist_m = torch.sqrt(dx**2 + dy**2)

        cell_angle = torch.atan2(dy, dx)
        cluster_yaw = torch.atan2(sin_yaw, cos_yaw).unsqueeze(1).expand(B, grid_h * grid_w, N)
        angle_diff = torch.abs(
            torch.atan2(torch.sin(cell_angle - cluster_yaw), torch.cos(cell_angle - cluster_yaw))
        )

        out_of_range = (dist_m > 9.0) | (angle_diff > math.radians(60.0))
        invalid_cluster = (~awake_mask).unsqueeze(1).expand(B, grid_h * grid_w, N)
        combined_mask = invalid_cluster | out_of_range

        all_masked = combined_mask.all(dim=-1, keepdim=True)
        safe_mask = combined_mask.clone()
        safe_mask[:, :, 0:1] = torch.where(
            all_masked, torch.zeros_like(all_masked), safe_mask[:, :, 0:1]
        )

        attn_mask = safe_mask.unsqueeze(1).expand(B, self.num_heads, grid_h * grid_w, N)
        attn_mask = attn_mask.reshape(B * self.num_heads, grid_h * grid_w, N)

        attn_out, _ = self.cross_attention(
            query=grid_q, key=cluster_kv, value=cluster_kv, attn_mask=attn_mask
        )
        attn_out = attn_out * (~all_masked).float()

        fused_tokens = self.post_attn_norm(grid_q + attn_out)
        spatial_features = fused_tokens.transpose(1, 2).contiguous().view(
            B, self.embed_dim, grid_h, grid_w
        )

        decoded = self.spatial_decoder(spatial_features)
        occ_prob = torch.sigmoid(decoded[:, 0, :, :])
        temp_heatmap = 24.0 + F.relu(decoded[:, 1, :, :])

        density_map = F.relu(decoded[:, 2, :, :]) * occ_prob
        pred_count = density_map.sum(dim=(1, 2))

        return {
            "occ_prob": occ_prob,
            "temp_heatmap": temp_heatmap,
            "density_map": density_map,
            "pred_count": pred_count,
        }


def extract_room_tensors(room: Room) -> Dict[str, torch.Tensor]:
    """
    Extract normalized sensor tensors for a Room.
    Applies physical hardware corrections (horizontal thermal flip, NMS + thermal gating,
    compass-to-math yaw) only to physical ESP32 clusters, leaving Isaac Sim tensors native.
    """
    clusters = list(room.clusters.values())
    if not clusters:
        return {
            "thermal": torch.zeros((1, 1, 1, 24, 32), dtype=torch.float32),
            "husky": torch.zeros((1, 1, MAX_HUSKY_BOXES, 5), dtype=torch.float32),
            "mmwave": torch.zeros((1, 1, 4), dtype=torch.float32),
            "pose": torch.zeros((1, 1, 9), dtype=torch.float32),
            "awake_mask": torch.zeros((1, 1), dtype=torch.bool),
        }

    thermal_list, husky_list, mmwave_list, pose_list, awake_list = [], [], [], [], []

    for c in clusters:
        is_physical = _is_physical_cluster(c)
        data = c.raw_telemetry or {}
        is_awake = bool(c.awake and data.get("awake", False))
        awake_list.append(is_awake)

        readings = data.get("readings", data)

        # 1. Thermal grid (only horizontally flip physical MLX90640 hardware)
        t_raw = readings.get("thermal", [])
        if isinstance(t_raw, dict):
            t_flat = t_raw.get("values", t_raw.get("pixels_c", []))
        else:
            t_flat = t_raw

        if len(t_flat) == 768 and is_awake:
            t_arr = np.nan_to_num(np.array(t_flat, dtype=np.float32), nan=22.0)
            t_c_2d = np.fliplr(t_arr.reshape(24, 32)).copy() if is_physical else t_arr.reshape(24, 32)
            t_grid = (t_c_2d[np.newaxis, :, :] - 20.0) / 20.0
        else:
            t_c_2d = None
            t_grid = np.zeros((1, 24, 32), dtype=np.float32)
        thermal_list.append(t_grid)

        # 2. HuskyLens bounding boxes
        raw_boxes = readings.get("husky", {}).get("boxes", []) if is_awake else []
        h_tensor = np.zeros((MAX_HUSKY_BOXES, 5), dtype=np.float32)

        if is_physical:
            ambient_c = float(np.median(t_c_2d)) if t_c_2d is not None else 24.5
            box_warm_thresh = max(27.5, ambient_c + 3.0)

            parsed_boxes = []
            for b in raw_boxes:
                box_id = b.get("id")
                if box_id is not None and box_id not in (1, 15):
                    continue
                x = float(b.get("x", b.get("xCenter", 160.0))) / 320.0
                y = float(b.get("y", b.get("yCenter", 120.0))) / 240.0
                w = float(b.get("w", b.get("width", 0.0))) / 320.0
                h = float(b.get("h", b.get("height", 0.0))) / 240.0
                if w <= 0.02 or h <= 0.02:
                    continue
                parsed_boxes.append((x, y, w, h))

            parsed_boxes.sort(key=lambda b: b[2] * b[3], reverse=True)

            accepted_boxes = []
            valid_idx = 0
            for x, y, w, h in parsed_boxes:
                if valid_idx >= MAX_HUSKY_BOXES:
                    break

                # Suppress overlapping fragment boxes
                x1, y1, x2, y2 = x - w / 2.0, y - h / 2.0, x + w / 2.0, y + h / 2.0
                is_dup = False
                for ax, ay, aw, ah in accepted_boxes:
                    ax1, ay1, ax2, ay2 = ax - aw / 2.0, ay - ah / 2.0, ax + aw / 2.0, ay + ah / 2.0
                    inter_w = max(0.0, min(x2, ax2) - max(x1, ax1))
                    inter_h = max(0.0, min(y2, ay2) - max(y1, ay1))
                    inter_area = inter_w * inter_h
                    min_area = min(w * h, aw * ah)
                    if min_area > 0 and (inter_area / min_area) > 0.25:
                        is_dup = True
                        break
                if is_dup:
                    continue

                # Full-box thermal gate with far-range relaxation
                if t_c_2d is not None:
                    tx1 = int(np.clip(((x1 - 0.5) * c.husky_fov_h / c.mlx_fov_h + 0.5) * 32, 0, 31))
                    tx2 = int(np.clip(((x2 - 0.5) * c.husky_fov_h / c.mlx_fov_h + 0.5) * 32, 0, 31))
                    ty1 = int(np.clip(((y1 - 0.5) * c.husky_fov_v / c.mlx_fov_v + 0.5) * 24, 0, 23))
                    ty2 = int(np.clip(((y2 - 0.5) * c.husky_fov_v / c.mlx_fov_v + 0.5) * 24, 0, 23))

                    patch = t_c_2d[
                        max(0, min(ty1, ty2) - 2) : min(24, max(ty1, ty2) + 3),
                        max(0, min(tx1, tx2) - 2) : min(32, max(tx1, tx2) + 3),
                    ]
                    peak_tx = int(np.argmax(t_c_2d) % 32)
                    mapped_tx = int((tx1 + tx2) // 2)
                    patch_max = float(patch.max()) if patch.size > 0 else 0.0
                    req_thresh = max(26.0, ambient_c + 1.5) if h < 0.45 else box_warm_thresh
                    print(
                        f"[Align Debug] id={c.cluster_id} husky_x={x:.2f} -> mapped_tx={mapped_tx} "
                        f"| thermal_peak_tx={peak_tx} | patch_max={patch_max:.1f}C (req={req_thresh:.1f}C)"
                    )
                    if patch.size == 0 or patch_max < req_thresh:
                        continue

                accepted_boxes.append((x, y, w, h))
                h_tensor[valid_idx] = [x, y, w, h, 1.0]
                valid_idx += 1
        else:
            # Isaac Sim: pass synthetic bounding boxes directly to match training distribution
            for idx, b in enumerate(raw_boxes[:MAX_HUSKY_BOXES]):
                x = float(b.get("x", b.get("xCenter", 160.0))) / 320.0
                y = float(b.get("y", b.get("yCenter", 120.0))) / 240.0
                w = float(b.get("w", b.get("width", 0.0))) / 320.0
                h = float(b.get("h", b.get("height", 0.0))) / 240.0
                h_tensor[idx] = [x, y, w, h, 1.0]

        husky_list.append(h_tensor)

        # 3. mmWave radar summary vector
        mm = readings.get("mmwave", {}) if is_awake else {}
        motion = bool(mm.get("motion", False))
        raw_range = float(mm.get("range_m", mm.get("range", 0.0)))
        raw_energy = float(mm.get("energy", 0.0))
        if is_physical and motion and raw_range <= 0.05:
            raw_range = 2.5
            raw_energy = max(raw_energy, 500.0)

        r_val = raw_range / MAX_RADAR_RANGE_M
        m_vec = np.array(
            [
                1.0 if motion else 0.0,
                np.clip(r_val, 0.0, 1.0),
                np.clip(raw_energy / 1000.0, 0.0, 1.0),
                np.clip(float(mm.get("targets", 0.0)) / MAX_RADAR_TARGETS, 0.0, 1.0),
            ],
            dtype=np.float32,
        )
        mmwave_list.append(m_vec)

        # 4. Pose vector (SQLite stores compass yaw for both physical and simulated clusters)
        local_x = c.x_offset - room.center_x
        local_y = c.y_offset - room.center_y
        yaw_deg = (90.0 - c.yaw_deg) % 360.0
        yaw_rad = math.radians(yaw_deg)
        pitch_rad = math.radians(c.pitch_deg)
        p_vec = np.array(
            [
                local_x / 10.0,
                local_y / 10.0,
                c.z_offset / 3.0,
                math.sin(yaw_rad),
                math.cos(yaw_rad),
                math.sin(pitch_rad),
                math.cos(pitch_rad),
                c.mlx_fov_h / 180.0,
                c.husky_fov_h / 180.0,
            ],
            dtype=np.float32,
        )
        pose_list.append(p_vec)

    return {
        "thermal": torch.tensor(np.array(thermal_list)).unsqueeze(0),
        "husky": torch.tensor(np.array(husky_list)).unsqueeze(0),
        "mmwave": torch.tensor(np.array(mmwave_list)).unsqueeze(0),
        "pose": torch.tensor(np.array(pose_list)).unsqueeze(0),
        "awake_mask": torch.tensor(np.array(awake_list, dtype=bool)).unsqueeze(0),
    }


def build_ground_truth_grids(
    gt_dict: dict,
    width_x: float = 6.0,
    length_y: float = 6.0,
    res: float = 0.25,
    sigma: float = GAUSSIAN_SIGMA_M,
    origin_x: float = 0.0,
    origin_y: float = 0.0,
) -> Tuple[torch.Tensor, torch.Tensor, torch.Tensor, torch.Tensor]:
    grid_w = max(1, int(np.ceil(width_x / res)))
    grid_h = max(1, int(np.ceil(length_y / res)))
    occ_grid = np.zeros((grid_h, grid_w), dtype=np.float32)
    density_grid = np.zeros((grid_h, grid_w), dtype=np.float32)

    half_w_m = (grid_w * res) / 2.0
    half_h_m = (grid_h * res) / 2.0
    xs = (np.arange(grid_w) + 0.5) * res - half_w_m
    ys = (np.arange(grid_h) + 0.5) * res - half_h_m
    xx, yy = np.meshgrid(xs, ys)

    humans = gt_dict.get("humans", [])
    for person in humans:
        px = float(person.get("x", 0.0)) - origin_x
        py = float(person.get("y", 0.0)) - origin_y

        gaussian = np.exp(-((xx - px) ** 2 + (yy - py) ** 2) / (2.0 * sigma**2))
        occ_grid = np.maximum(occ_grid, gaussian)
        g_sum = np.sum(gaussian)
        if g_sum > 1e-6:
            density_grid += gaussian / g_sum

    temp_grid = 24.0 + (9.0 * occ_grid)
    count = float(gt_dict.get("occupancy_count", len(humans)))

    return (
        torch.tensor(occ_grid),
        torch.tensor(temp_grid),
        torch.tensor(density_grid),
        torch.tensor(count),
    )


def compute_multitask_loss(
    outputs: Dict[str, torch.Tensor],
    gt_occ: torch.Tensor,
    gt_temp: torch.Tensor,
    gt_density: torch.Tensor,
    gt_count: torch.Tensor,
) -> torch.Tensor:
    eps = 1e-6
    occ_prob = outputs["occ_prob"]
    bce = -(
        15.0 * gt_occ * torch.log(occ_prob + eps)
        + (1.0 - gt_occ) * torch.log(1.0 - occ_prob + eps)
    )
    loss_occ = bce.mean()
    loss_temp = F.smooth_l1_loss(outputs["temp_heatmap"], gt_temp)
    loss_density = F.mse_loss(outputs["density_map"], gt_density)
    loss_count = F.smooth_l1_loss(outputs["pred_count"], gt_count.float())
    return (10.0 * loss_occ) + (1.0 * loss_temp) + (50.0 * loss_density) + (2.0 * loss_count)


@torch.no_grad()
def ml_update_room_state(
    room: Room,
    model: MultiClusterRoomNet,
    prob_threshold: float = 0.11,
    physical_prob_threshold: float = 0.35,
) -> Dict:
    """
    Run inference for a room and return unnormalized detections and intrusions
    in building-centered meters.
    """
    model.eval()
    device = next(model.parameters()).device
    batch = extract_room_tensors(room)

    clusters = list(room.clusters.values())
    has_physical = any(_is_physical_cluster(cl) for cl in clusters)
    active_thresh = physical_prob_threshold if has_physical else prob_threshold

    t_raw_c = batch["thermal"] * 20.0 + 20.0
    h_count = int((batch["husky"][..., 4] > 0).sum().item())
    c_ids = [cl.cluster_id for cl in clusters]
    c_phys = [_is_physical_cluster(cl) for cl in clusters]
    c_yaws = [round(float(cl.yaw_deg), 1) for cl in clusters]
    raw_husky_counts = [
        len((cl.raw_telemetry or {}).get("readings", cl.raw_telemetry or {}).get("husky", {}).get("boxes", []))
        for cl in clusters
    ]
    print(
        f"[Tensor Debug] room={room.name} ids={c_ids} phys={c_phys} yaws={c_yaws} | "
        f"awake={batch['awake_mask'][0].tolist()} | "
        f"thermal_max={t_raw_c.max().item():.1f}C | "
        f"raw_husky={raw_husky_counts} tensor_husky={h_count} | "
        f"mmwave={batch['mmwave'][0].tolist()} | "
        f"pose_xy_m={(batch['pose'][0, :, 0:2] * 10.0).tolist()}"
    )
    print(f"[Pose Debug] pose[0]={np.round(batch['pose'][0].numpy(), 3).tolist()}")
    print(f"[Husky Debug] husky[0,0,:2]={np.round(batch['husky'][0, 0, :2].numpy(), 4).tolist()}")

    outputs = model(
        thermal=batch["thermal"].to(device),
        husky=batch["husky"].to(device),
        mmwave=batch["mmwave"].to(device),
        pose=batch["pose"].to(device),
        awake_mask=batch["awake_mask"].to(device),
        grid_h=room.grid_h,
        grid_w=room.grid_w,
        resolution=room.resolution,
    )

    new_heatmap = outputs["temp_heatmap"][0].cpu().numpy().astype(float)
    room.heatmap = (0.7 * new_heatmap) + (0.3 * room.heatmap)

    prob_tensor = outputs["occ_prob"].unsqueeze(1)
    max_prob = float(prob_tensor.max().item())

    local_max = F.max_pool2d(prob_tensor, kernel_size=3, stride=1, padding=1)
    is_peak = (prob_tensor == local_max) & (prob_tensor >= active_thresh)
    peak_y, peak_x = torch.where(is_peak[0, 0])

    half_w_m = (room.grid_w * room.resolution) / 2.0
    half_h_m = (room.grid_h * room.resolution) / 2.0

    detected_humans = []
    ml_intrusions = []
    for gy, gx in zip(peak_y.tolist(), peak_x.tolist()):
        local_x = (gx + 0.5) * room.resolution - half_w_m
        local_y = (gy + 0.5) * room.resolution - half_h_m
        bldg_x = round(local_x + room.center_x, 3)
        bldg_y = round(local_y + room.center_y, 3)
        conf = round(float(prob_tensor[0, 0, gy, gx].item()), 3)

        detected_humans.append({"x": bldg_x, "y": bldg_y, "confidence": conf})
        for zone in room.restricted_zones:
            if zone.contains(bldg_x, bldg_y):
                ml_intrusions.append(
                    {
                        "zone_id": zone.zone_id,
                        "zone_name": zone.name,
                        "confirmed_human": True,
                        "target_xy": {"x": bldg_x, "y": bldg_y},
                        "confidence": conf,
                    }
                )

    gated_density = outputs["density_map"][0] * (outputs["occ_prob"][0] >= active_thresh).float()
    gated_count = float(gated_density.sum().item())

    print(
        f"[ML Debug] room={room.name} mode={'PHYS' if has_physical else 'SIM'} "
        f"thresh={active_thresh} max_prob={max_prob:.3f} "
        f"peaks={len(detected_humans)} gated_count={gated_count:.2f}"
    )

    if has_physical:
        # Physical hardware fallback & phantom-peak suppression
        c = next((cl for cl in clusters if cl.awake and _is_physical_cluster(cl)), None)
        husky_humans = []
        t_has_warm_human = False

        if c is not None:
            c_idx = clusters.index(c)
            t_grid_c = (batch["thermal"][0, c_idx, 0].cpu().numpy() * 20.0) + 20.0
            ambient_c = float(np.median(t_grid_c))
            t_has_warm_human = float(t_grid_c.max()) >= max(29.0, ambient_c + 4.0)

            h_boxes_tensor = batch["husky"][0, c_idx]
            math_yaw_deg = (90.0 - c.yaw_deg) % 360.0
            for i in range(h_boxes_tensor.shape[0]):
                if h_boxes_tensor[i, 4] > 0:
                    x_norm = float(h_boxes_tensor[i, 0].item())
                    h_norm = float(h_boxes_tensor[i, 3].item())
                    angle_offset_deg = (0.5 - x_norm) * c.husky_fov_h
                    ray_rad = math.radians(math_yaw_deg + angle_offset_deg)
                    est_dist = float(np.clip(2.05 / max(h_norm, 0.20), 0.8, 8.5))
                    px = round(c.x_offset + est_dist * math.cos(ray_rad), 3)
                    py = round(c.y_offset + est_dist * math.sin(ray_rad), 3)
                    husky_humans.append({"x": px, "y": py, "confidence": round(max_prob, 3)})

        if husky_humans:
            detected_humans = husky_humans
        elif not t_has_warm_human:
            detected_humans = []
        elif not detected_humans and c is not None:
            peak_idx = int(np.argmax(t_grid_c))
            ty, tx = divmod(peak_idx, 32)
            math_yaw_deg = (90.0 - c.yaw_deg) % 360.0
            angle_offset_deg = (0.5 - (tx + 0.5) / 32.0) * c.mlx_fov_h
            ray_rad = math.radians(math_yaw_deg + angle_offset_deg)
            px = round(c.x_offset + 2.5 * math.cos(ray_rad), 3)
            py = round(c.y_offset + 2.5 * math.sin(ray_rad), 3)
            detected_humans.append({"x": px, "y": py, "confidence": round(max_prob, 3)})

        discrete_count = len(detected_humans)
    else:
        # Isaac Sim: use ML peaks if confident, otherwise fuse HuskyLens rays across all awake clusters
        if not detected_humans:
            raw_pts = []
            half_w_m = (room.grid_w * room.resolution) / 2.0
            half_h_m = (room.grid_h * room.resolution) / 2.0
            min_x, max_x = room.center_x - half_w_m, room.center_x + half_w_m
            min_y, max_y = room.center_y - half_h_m, room.center_y + half_h_m

            for c_idx, cl in enumerate(clusters):
                if not batch["awake_mask"][0, c_idx]:
                    continue
                h_boxes_tensor = batch["husky"][0, c_idx]
                math_yaw_deg = (90.0 - cl.yaw_deg) % 360.0

                for i in range(h_boxes_tensor.shape[0]):
                    if h_boxes_tensor[i, 4] > 0:
                        x_norm = float(h_boxes_tensor[i, 0].item())
                        y_norm = float(h_boxes_tensor[i, 1].item())
                        h_norm = float(h_boxes_tensor[i, 3].item())

                        angle_offset_deg = (0.5 - x_norm) * cl.husky_fov_h
                        ray_rad = math.radians(math_yaw_deg + angle_offset_deg)

                        # Project bottom of bounding box onto the floor (z = 0) using height & pitch
                        y_bot = min(0.98, y_norm + h_norm / 2.0)
                        elev_deg = cl.pitch_deg + (0.5 - y_bot) * cl.husky_fov_v
                        if elev_deg < -5.0 and cl.z_offset > 0.3:
                            horiz_dist = float(np.clip(cl.z_offset / math.tan(math.radians(-elev_deg)), 0.5, 9.5))
                        else:
                            slant_dist = float(np.clip(1.0 / max(h_norm, 0.10), 0.8, 9.5))
                            dz = max(0.0, cl.z_offset - 0.9)
                            horiz_dist = math.sqrt(max(0.25, slant_dist**2 - dz**2))

                        px = float(np.clip(cl.x_offset + horiz_dist * math.cos(ray_rad), min_x, max_x))
                        py = float(np.clip(cl.y_offset + horiz_dist * math.sin(ray_rad), min_y, max_y))
                        raw_pts.append((px, py))

            # Use mmWave radar target count as the exact cluster target (4 in Room A, 2 in Room B)
            radar_targets = [
                int(round(float(batch["mmwave"][0, idx, 3].item()) * MAX_RADAR_TARGETS))
                for idx in range(len(clusters))
                if batch["awake_mask"][0, idx]
            ]
            target_k = max(radar_targets) if radar_targets else 0

            groups = [[pt] for pt in raw_pts]
            if target_k > 0:
                # Merge closest pairs until exactly target_k groups remain (prevents both over- and under-counting)
                while len(groups) > target_k:
                    best_pair = (0, 1)
                    best_d = float("inf")
                    for i in range(len(groups)):
                        gx_i = sum(p[0] for p in groups[i]) / len(groups[i])
                        gy_i = sum(p[1] for p in groups[i]) / len(groups[i])
                        for j in range(i + 1, len(groups)):
                            gx_j = sum(p[0] for p in groups[j]) / len(groups[j])
                            gy_j = sum(p[1] for p in groups[j]) / len(groups[j])
                            d = math.hypot(gx_i - gx_j, gy_i - gy_j)
                            if d < best_d:
                                best_d = d
                                best_pair = (i, j)
                    i, j = best_pair
                    groups[i].extend(groups[j])
                    groups.pop(j)
            else:
                # Fallback distance merge if radar reports 0
                while len(groups) > 1:
                    best_pair = None
                    best_d = 1.5
                    for i in range(len(groups)):
                        gx_i = sum(p[0] for p in groups[i]) / len(groups[i])
                        gy_i = sum(p[1] for p in groups[i]) / len(groups[i])
                        for j in range(i + 1, len(groups)):
                            gx_j = sum(p[0] for p in groups[j]) / len(groups[j])
                            gy_j = sum(p[1] for p in groups[j]) / len(groups[j])
                            d = math.hypot(gx_i - gx_j, gy_i - gy_j)
                            if d < best_d:
                                best_d = d
                                best_pair = (i, j)
                    if best_pair is None:
                        break
                    i, j = best_pair
                    groups[i].extend(groups[j])
                    groups.pop(j)

            for group in groups:
                fx = round(sum(p[0] for p in group) / len(group), 3)
                fy = round(sum(p[1] for p in group) / len(group), 3)
                conf = round(max(max_prob, 0.5), 3)
                detected_humans.append({"x": fx, "y": fy, "confidence": conf})

                for zone in room.restricted_zones:
                    if zone.contains(fx, fy):
                        ml_intrusions.append(
                            {
                                "zone_id": zone.zone_id,
                                "zone_name": zone.name,
                                "confirmed_human": True,
                                "target_xy": {"x": fx, "y": fy},
                                "confidence": conf,
                            }
                        )

        discrete_count = len(detected_humans)

    return {
        "predicted_occupancy_count": round(gated_count, 2),
        "discrete_occupancy_count": discrete_count,
        "detected_humans_xy": detected_humans,
        "ml_intrusions": ml_intrusions,
    }