import numpy as np

def pixel_to_angles(x_pixel: float, y_pixel: float, w_grid: float, h_grid: float, fov_h: float, fov_v: float):
    x_center = (w_grid - 1.0) / 2.0
    y_center = (h_grid - 1.0) / 2.0
    theta = ((x_pixel - x_center) / w_grid) * fov_h
    phi = ((y_center - y_pixel) / h_grid) * fov_v  
    return theta, phi
