import math
import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F
from typing import Dict, List, Tuple
from models import Room, SensorCluster

MAX_HUSKY_BOXES = 10         
MAX_RADAR_TARGETS = 10.0     
MAX_RADAR_RANGE_M = 12.0     
MAX_SENSOR_RADIUS_M = 10.0   
GAUSSIAN_SIGMA_M = 0.22      

class ClusterEncoder(nn.Module):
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
            nn.ReLU(inplace=True)
        )
        self.husky_branch = nn.Sequential(
            nn.Linear(5, 32),
            nn.ReLU(inplace=True),
            nn.Linear(32, 32),
            nn.ReLU(inplace=True)
        )
        self.radar_branch = nn.Sequential(
            nn.Linear(4, 16),
            nn.ReLU(inplace=True),
            nn.Linear(16, 16),
            nn.ReLU(inplace=True)
        )
        self.pose_branch = nn.Sequential(
            nn.Linear(9, 32),
            nn.ReLU(inplace=True),
            nn.Linear(32, 32),
            nn.ReLU(inplace=True)
        )
        self.fusion_head = nn.Sequential(
            nn.Linear(144, embed_dim),
            nn.LayerNorm(embed_dim),
            nn.ReLU(inplace=True)
        )

    def forward(self, thermal: torch.Tensor, husky: torch.Tensor, mmwave: torch.Tensor, pose: torch.Tensor) -> torch.Tensor:
        B, N = thermal.shape[:2]
        
        t_out = self.thermal_branch(thermal.view(B * N, 1, 24, 32))               
        
        # Reshape Husky and isolate the 5th element (validity mask)
        h_flat = husky.view(B * N, MAX_HUSKY_BOXES, 5)
        valid_mask = h_flat[:, :, 4:5]  # (B*N, K, 1)
        h_all = self.husky_branch(h_flat)
        
        # Apply a highly negative value to padded slots so MaxPool explicitly ignores them
        h_all = h_all.masked_fill(valid_mask == 0.0, -1e9)
        h_out = torch.max(h_all, dim=1)[0]                                        
        # Reset completely empty arrays (all -1e9) back to zeros
        h_out = torch.where(h_out == -1e9, torch.zeros_like(h_out), h_out)
        
        m_out = self.radar_branch(mmwave.view(B * N, 4))                          
        p_out = self.pose_branch(pose.view(B * N, 9))                             
        
        concat_features = torch.cat([t_out, h_out, m_out, p_out], dim=-1)         
        cluster_embeddings = self.fusion_head(concat_features)                    
        return cluster_embeddings.view(B, N, -1)

class MultiClusterRoomNet(nn.Module):
    def __init__(self, embed_dim: int = 128, num_heads: int = 4):
        super().__init__()
        self.embed_dim = embed_dim
        self.num_heads = num_heads
        self.encoder = ClusterEncoder(embed_dim=embed_dim)
        self.grid_query_net = nn.Sequential(
            nn.Linear(4, 64),
            nn.ReLU(inplace=True),
            nn.Linear(64, embed_dim),
            nn.LayerNorm(embed_dim)
        )
        self.cross_attention = nn.MultiheadAttention(
            embed_dim=embed_dim,
            num_heads=num_heads,
             dropout=0.1,
            batch_first=True
        )
        self.post_attn_norm = nn.LayerNorm(embed_dim)
        self.spatial_decoder = nn.Sequential(
            nn.Conv2d(embed_dim, 64, kernel_size=3, padding=1),
            nn.BatchNorm2d(64),
            nn.ReLU(inplace=True),
            nn.Conv2d(64, 32, kernel_size=3, padding=1),
            nn.BatchNorm2d(32),
            nn.ReLU(inplace=True),
            nn.Conv2d(32, 3, kernel_size=1)
        )

    def _build_dynamic_grid(self, B: int, H: int, W: int, res: float, device: torch.device) -> Tuple[torch.Tensor, torch.Tensor]:
        ys_m = (torch.arange(H, device=device, dtype=torch.float32) + 0.5) * res
        xs_m = (torch.arange(W, device=device, dtype=torch.float32) + 0.5) * res
        gy_m, gx_m = torch.meshgrid(ys_m, xs_m, indexing="ij")
        gy_norm = gy_m / max(0.1, H * res)
        gx_norm = gx_m / max(0.1, W * res)
        cell_xy_m = torch.stack([gx_m, gy_m], dim=-1).view(1, H * W, 2).expand(B, -1, -1)
        query_in = torch.stack([gx_m / 10.0, gy_m / 10.0, gx_norm, gy_norm], dim=-1)
        query_in = query_in.view(1, H * W, 4).expand(B, -1, -1)
        return query_in, cell_xy_m

    def forward(self, thermal: torch.Tensor, husky: torch.Tensor, mmwave: torch.Tensor, pose: torch.Tensor, awake_mask: torch.Tensor, grid_h: int = 24, grid_w: int = 24, resolution: float = 0.25) -> Dict[str, torch.Tensor]:
        B, N = thermal.shape[:2]
        device = thermal.device
        
        cluster_kv = self.encoder(thermal, husky, mmwave, pose)
        query_in, cell_xy_m = self._build_dynamic_grid(B, grid_h, grid_w, resolution, device)
        grid_q = self.grid_query_net(query_in)
        
        # Extract cluster positions and trigonometric headings
        cluster_xy_m = pose[:, :, 0:2] * 10.0                              
        sin_yaw = pose[:, :, 3]
        cos_yaw = pose[:, :, 4]
        
        # Calculate cell-to-cluster distance
        cell_xy_expand = cell_xy_m.unsqueeze(3).expand(B, grid_h * grid_w, 2, N)
        cluster_xy_expand = cluster_xy_m.transpose(1, 2).unsqueeze(1).expand(B, grid_h * grid_w, 2, N)
        dx = cell_xy_expand[:, :, 0, :] - cluster_xy_expand[:, :, 0, :]    
        dy = cell_xy_expand[:, :, 1, :] - cluster_xy_expand[:, :, 1, :]    
        dist_m = torch.sqrt(dx**2 + dy**2)
        
        # Calculate relative angle between the grid cell and the cluster's forward vector
        cell_angle = torch.atan2(dy, dx)
        cluster_yaw = torch.atan2(sin_yaw, cos_yaw).unsqueeze(1).expand(B, grid_h * grid_w, N)
        angle_diff = torch.abs(torch.atan2(torch.sin(cell_angle - cluster_yaw), torch.cos(cell_angle - cluster_yaw)))
        
        # Out of bounds: greater than 9.0m OR outside a 120-degree total FOV (60 deg off-center)
        out_of_range = (dist_m > 9.0) | (angle_diff > math.radians(60.0))
        
        invalid_cluster = (~awake_mask).unsqueeze(1).expand(B, grid_h * grid_w, N)
        combined_mask = invalid_cluster | out_of_range                     
        
        all_masked = combined_mask.all(dim=-1, keepdim=True)               
        safe_mask = combined_mask.clone()
        safe_mask[:, :, 0:1] = torch.where(all_masked, torch.zeros_like(all_masked), safe_mask[:, :, 0:1])
        
        attn_mask = safe_mask.unsqueeze(1).expand(B, self.num_heads, grid_h * grid_w, N)
        attn_mask = attn_mask.reshape(B * self.num_heads, grid_h * grid_w, N)
        
        attn_out, _ = self.cross_attention(query=grid_q, key=cluster_kv, value=cluster_kv, attn_mask=attn_mask)
        attn_out = attn_out * (~all_masked).float()
        
        fused_tokens = self.post_attn_norm(grid_q + attn_out)              
        spatial_features = fused_tokens.transpose(1, 2).contiguous().view(B, self.embed_dim, grid_h, grid_w)
        
        decoded = self.spatial_decoder(spatial_features)                   
        occ_prob = torch.sigmoid(decoded[:, 0, :, :])    
        # Ensure decoded output matches the 24.0C simulation baseline                  
        temp_heatmap = 24.0 + F.relu(decoded[:, 1, :, :])                  
        density_map = F.relu(decoded[:, 2, :, :])                          
        pred_count = density_map.sum(dim=(1, 2))                           
        
        return {"occ_prob": occ_prob, "temp_heatmap": temp_heatmap, "density_map": density_map, "pred_count": pred_count}

def extract_room_tensors(room: Room) -> Dict[str, torch.Tensor]:
    clusters = list(room.clusters.values())
    N = max(1, len(clusters))
    thermal_list, husky_list, mmwave_list, pose_list, awake_list = [], [], [], [], []
    
    AMBIENT_TEMP = 24.0
    HUMAN_TEMP = 33.0

    for c in clusters:
        data = c.raw_telemetry or {}
        is_awake = bool(c.awake and data.get("awake", False))
        awake_list.append(is_awake)
        
        # Navigate new readings wrapper or fallback to base data
        readings = data.get("readings", data)
        
        t_raw = readings.get("thermal", [])
        if isinstance(t_raw, dict): 
            t_flat = t_raw.get("values", t_raw.get("pixels_c", []))
        else:
            t_flat = t_raw
            
        if len(t_flat) == 768 and is_awake:
            t_grid = (np.array(t_flat, dtype=np.float32).reshape(1, 24, 32) - AMBIENT_TEMP) / (HUMAN_TEMP - AMBIENT_TEMP)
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
        m_vec = np.array([
            1.0 if mm.get("motion", False) else 0.0,
            np.clip(r_val, 0.0, 1.0),
            np.clip(float(mm.get("energy", 0.0)) / 1000.0, 0.0, 1.0),
            np.clip(float(mm.get("targets", 0.0)) / MAX_RADAR_TARGETS, 0.0, 1.0)
        ], dtype=np.float32)
        mmwave_list.append(m_vec)
        
        yaw_rad = math.radians(c.yaw_deg)
        pitch_rad = math.radians(c.pitch_deg)
        p_vec = np.array([
            c.x_offset / 10.0, c.y_offset / 10.0, c.z_offset / 3.0,
            math.sin(yaw_rad), math.cos(yaw_rad), math.sin(pitch_rad), math.cos(pitch_rad),
            c.mlx_fov_h / 180.0, c.husky_fov_h / 180.0
        ], dtype=np.float32)
        pose_list.append(p_vec)
        
    return {
        "thermal": torch.tensor(np.array(thermal_list)).unsqueeze(0),
        "husky": torch.tensor(np.array(husky_list)).unsqueeze(0),
        "mmwave": torch.tensor(np.array(mmwave_list)).unsqueeze(0),
        "pose": torch.tensor(np.array(pose_list)).unsqueeze(0),
        "awake_mask": torch.tensor(np.array(awake_list, dtype=bool)).unsqueeze(0)
    }

def build_ground_truth_grids(gt_dict: dict, width_x: float = 6.0, length_y: float = 6.0, res: float = 0.25, sigma: float = GAUSSIAN_SIGMA_M) -> Tuple[torch.Tensor, torch.Tensor, torch.Tensor, torch.Tensor]:
    grid_w, grid_h = int(np.ceil(width_x / res)), int(np.ceil(length_y / res))
    occ_grid = np.zeros((grid_h, grid_w), dtype=np.float32)
    density_grid = np.zeros((grid_h, grid_w), dtype=np.float32)
    
    xs = (np.arange(grid_w) + 0.5) * res
    ys = (np.arange(grid_h) + 0.5) * res
    xx, yy = np.meshgrid(xs, ys)
    
    humans = gt_dict.get("humans", [])
    for person in humans:
        px, py = float(person["x"]), float(person["y"])
        gaussian = np.exp(-((xx - px) ** 2 + (yy - py) ** 2) / (2.0 * sigma ** 2))
        occ_grid = np.maximum(occ_grid, gaussian)
        g_sum = np.sum(gaussian)
        if g_sum > 1e-6: 
            density_grid += (gaussian / g_sum)
            
    temp_grid = 24.0 + (9.0 * occ_grid)
    count = float(gt_dict.get("occupancy_count", len(humans)))
    
    return torch.tensor(occ_grid), torch.tensor(temp_grid), torch.tensor(density_grid), torch.tensor(count)

def compute_multitask_loss(outputs: Dict[str, torch.Tensor], gt_occ: torch.Tensor, gt_temp: torch.Tensor, gt_density: torch.Tensor, gt_count: torch.Tensor) -> torch.Tensor:
    eps = 1e-6
    occ_prob = outputs["occ_prob"]
    bce = -(15.0 * gt_occ * torch.log(occ_prob + eps) + (1.0 - gt_occ) * torch.log(1.0 - occ_prob + eps))
    loss_occ = bce.mean()
    loss_temp = F.smooth_l1_loss(outputs["temp_heatmap"], gt_temp)
    loss_density = F.mse_loss(outputs["density_map"], gt_density)
    loss_count = F.smooth_l1_loss(outputs["pred_count"], gt_count.float())
    return (10.0 * loss_occ) + (1.0 * loss_temp) + (50.0 * loss_density) + (2.0 * loss_count)

@torch.no_grad()
@torch.no_grad()
def ml_update_room_state(room: Room, model: MultiClusterRoomNet, prob_threshold: float = 0.65) -> Dict:
    model.eval()
    batch = extract_room_tensors(room)
    outputs = model(
        thermal=batch["thermal"], husky=batch["husky"], mmwave=batch["mmwave"],
        pose=batch["pose"], awake_mask=batch["awake_mask"],
        grid_h=room.grid_h, grid_w=room.grid_w, resolution=room.resolution
    )
    
    # Smooth temperature updates (70% new frame, 30% historical)
    new_heatmap = outputs["temp_heatmap"][0].cpu().numpy().astype(float)
    room.heatmap = (0.7 * new_heatmap) + (0.3 * room.heatmap)
    
    # Smooth occupancy probability maps before NMS to reduce flicker
    prob_tensor = outputs["occ_prob"].unsqueeze(1)
    
    local_max = F.max_pool2d(prob_tensor, kernel_size=3, stride=1, padding=1)
    is_peak = (prob_tensor == local_max) & (prob_tensor >= prob_threshold)
    peak_y, peak_x = torch.where(is_peak[0, 0])
    
    detected_humans = []
    ml_intrusions = []
    for gy, gx in zip(peak_y.tolist(), peak_x.tolist()):
        world_x = round((gx + 0.5) * room.resolution, 2)
        world_y = round((gy + 0.5) * room.resolution, 2)
        conf = round(float(prob_tensor[0, 0, gy, gx].item()), 3)
        
        detected_humans.append({"x": world_x, "y": world_y, "confidence": conf})
        for zone in room.restricted_zones:
            if zone.contains(world_x, world_y):
                ml_intrusions.append({"zone_id": zone.zone_id, "zone_name": zone.name, "confirmed_human": True, "target_xy": {"x": world_x, "y": world_y}, "confidence": conf})
                
    raw_count = float(outputs["pred_count"][0].item())
    return {"predicted_occupancy_count": round(raw_count, 2), "discrete_occupancy_count": max(len(detected_humans), int(round(raw_count))), "detected_humans_xy": detected_humans, "ml_intrusions": ml_intrusions}
