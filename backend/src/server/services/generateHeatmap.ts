import { DatabaseSync } from "node:sqlite";
import { buildingRow } from "./buildingFor.js";
import { BuildingHeatmapQuery } from "@ssd/contracts";


type BuildingDimensions = {
  width: number;
  length: number;
};

type HeatmapRoom = {
  id: string;
  x: number;
  y: number;
  width: number;
  length: number;
};

type HeatmapReading = {
  room_id: string;
  count: number | null;
  positions: string;
  duration_seconds: number;
};

type HeatmapCell = {
  x: number;
  y: number;
  occupancy: number;
};

type Position = {
  x: number;
  y: number;
};

/**
 * Parse a stored positions JSON string.
 *
 * Supports:
 *   [{ "x": 1.5, "y": 2.0 }]
 *   [[1.5, 2.0]]
 *
 * Coordinates are in meters relative to the building center.
 */
function parsePositions(value: string): Position[] {
  const parsed: unknown = JSON.parse(value);

  if (!Array.isArray(parsed)) {
    throw new Error('Invalid reading positions: expected an array');
  }

  return parsed.flatMap((entry): Position[] => {
    if (
      typeof entry === 'object' &&
      entry !== null &&
      !Array.isArray(entry) &&
      'x' in entry &&
      'y' in entry &&
      typeof entry.x === 'number' &&
      typeof entry.y === 'number' &&
      Number.isFinite(entry.x) &&
      Number.isFinite(entry.y)
    ) {
      return [{ x: entry.x, y: entry.y }];
    }

    if (
      Array.isArray(entry) &&
      entry.length >= 2 &&
      typeof entry[0] === 'number' &&
      typeof entry[1] === 'number' &&
      Number.isFinite(entry[0]) &&
      Number.isFinite(entry[1])
    ) {
      return [{ x: entry[0], y: entry[1] }];
    }

    return [];
  });
}

/**
 * Generate a building-level occupancy heatmap.
 *
 * Each cell represents one square meter, except for cells
 * clipped along the building's outer boundaries.
 *
 * Occupancy is measured in person-seconds.
 */
export function generateBuildingHeatmap(
  building: BuildingDimensions,
  rooms: HeatmapRoom[],
  readings: HeatmapReading[]
): HeatmapCell[] {
  const { width, length } = building;

  if (
    !Number.isFinite(width) ||
    !Number.isFinite(length) ||
    width <= 0 ||
    length <= 0
  ) {
    throw new Error('Invalid building dimensions');
  }

  // Number of cells along each axis.
  const columns = Math.ceil(width);
  const rows = Math.ceil(length);

  // Building boundaries in building-centered coordinates.
  const minX = -width / 2;
  const minY = -length / 2;

  // Store occupancy using a key derived from the grid coordinates.
  const occupancy = new Map<string, number>();

  const cellKey = (x: number, y: number) => `${x},${y}`;

  // Initialize every cell, including empty cells.
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < columns; x++) {
      occupancy.set(cellKey(x, y), 0);
    }
  }

  /**
   * Convert a building-centered position into a grid cell.
   * Positions outside the building are ignored.
   */
  function cellForPosition(position: Position): {
    x: number;
    y: number;
  } | null {
    const x = Math.floor(position.x - minX);
    const y = Math.floor(position.y - minY);

    if (
      x < 0 ||
      x >= columns ||
      y < 0 ||
      y >= rows
    ) {
      return null;
    }

    return { x, y };
  }

  /**
   * Find every grid cell that intersects a room
   * with positive intersection area.
   */
  function cellsForRoom(room: HeatmapRoom): {
    x: number;
    y: number;
  }[] {
    const roomMinX = room.x - room.width / 2;
    const roomMaxX = room.x + room.width / 2;
    const roomMinY = room.y - room.length / 2;
    const roomMaxY = room.y + room.length / 2;

    const result: { x: number; y: number }[] = [];

    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < columns; x++) {
        const cellMinX = minX + x;
        const cellMaxX = Math.min(cellMinX + 1, width + minX);

        const cellMinY = minY + y;
        const cellMaxY = Math.min(cellMinY + 1, length + minY);

        const overlapX = Math.min(cellMaxX, roomMaxX)
          - Math.max(cellMinX, roomMinX);

        const overlapY = Math.min(cellMaxY, roomMaxY)
          - Math.max(cellMinY, roomMinY);

        // Boundary contact alone does not count.
        if (overlapX > 0 && overlapY > 0) {
          result.push({ x, y });
        }
      }
    }

    return result;
  }

  // Cache room-to-cell mappings so they aren't recalculated
  // for every reading.
  const roomCells = new Map<
    string,
    { x: number; y: number }[]
  >();

  const roomById = new Map(rooms.map(room => [room.id, room]));

  for (const room of rooms) {
    roomCells.set(room.id, cellsForRoom(room));
  }

  // Aggregate occupancy from each reading.
  for (const reading of readings) {
    const room = roomById.get(reading.room_id);

    if (!room) {
      throw new Error(
        `Reading references unknown room: ${reading.room_id}`
      );
    }

    const duration = reading.duration_seconds;

    if (!Number.isFinite(duration) || duration < 0) {
      throw new Error('Invalid reading duration');
    }

    if (duration === 0) {
      continue;
    }

    const positions = parsePositions(reading.positions);

    // If count is known, don't assign more recorded positions
    // than the total number of people in the reading.
    const recordedPositions = reading.count === null
      ? positions
      : positions.slice(0, Math.max(0, reading.count));

    // Add person-seconds for each recorded position.
    for (const position of recordedPositions) {
      const cell = cellForPosition(position);

      if (!cell) {
        continue;
      }

      const key = cellKey(cell.x, cell.y);
      occupancy.set(
        key,
        (occupancy.get(key) ?? 0) + duration
      );
    }

    // Distribute people without recorded positions evenly
    // across the cells intersecting their room.
    if (reading.count !== null) {
      const unassigned = Math.max(
        0,
        reading.count - recordedPositions.length
      );

      const cells = roomCells.get(room.id) ?? [];

      if (unassigned > 0 && cells.length > 0) {
        const contribution =
          (unassigned * duration) / cells.length;

        for (const cell of cells) {
          const key = cellKey(cell.x, cell.y);

          occupancy.set(
            key,
            (occupancy.get(key) ?? 0) + contribution
          );
        }
      }
    }
  }

  // Convert the map into the response format.
  return Array.from(occupancy, ([key, value]) => {
    const [x, y] = key.split(',').map(Number);

    return {
      x,
      y,
      occupancy: value,
    };
  });
}