import { DatabaseSync } from "node:sqlite";
import { buildingRow } from "./buildingFor.js";
import { BuildingHeatmapQuery } from "@ssd/contracts";

export function generateBuildingHeatmap(db: DatabaseSync, building: buildingRow, query: BuildingHeatmapQuery){
    
}