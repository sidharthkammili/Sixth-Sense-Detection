import type { Building, BuildingHeatmapResponse, ClusterSensorConfig, ReadingHistory, Room, Sensor } from '@ssd/contracts';

export const sensorSpecs = {
  mmwave: { name: 'C4001 presence', range: 2.4, fov: 180, color: '#42b8a5' },
  thermal: { name: 'MLX90640 thermal', range: 3.5, fov: 99, color: '#e6a94a' },
  husky: { name: 'HuskyLens camera', range: 9, fov: 60, color: '#8baeff' },
} satisfies Record<Sensor['type'], { name: string; range: number; fov: number; color: string }>;

// The viewBox keeps building-centered coordinates in meters. SVG y increases downward.
function toSvgY(buildingY: number) {
  return -buildingY;
}

// The preview uses rotation as clockwise yaw from up. Pitch and mounting z are outside this top-down projection.
function pointAtYaw(svgX: number, svgY: number, range: number, yawDegrees: number) {
  const angleRadians = yawDegrees * Math.PI / 180;
  return { x: svgX + range * Math.sin(angleRadians), y: svgY - range * Math.cos(angleRadians) };
}

export const heatmapPalette = [
  '#a9b5bf', '#fee8ad', '#fdd37e', '#fbbb55', '#f8a245', '#f4873a',
  '#ed6a35', '#de4f39', '#cf3743', '#be2350', '#a91655',
] as const;

type HeatmapGridData = Pick<BuildingHeatmapResponse, 'width' | 'length' | 'cells'> & { scaleMax: number };

function HeatmapGrid({ width, length, cells, scaleMax }: HeatmapGridData) {
  return <g aria-label="Occupancy grid" fillOpacity=".68" stroke="#102334" strokeOpacity=".22" strokeWidth=".45">
    {cells.map(({ x, y, occupancy }) => {
      const cellWidth = Math.min(1, width - x);
      const cellLength = Math.min(1, length - y);
      if (cellWidth <= 0 || cellLength <= 0) return null;

      // Indices start at the lower-left corner. SVG rects start at the top edge.
      const worldX = -width / 2 + x;
      const worldY = -length / 2 + y;
      const colorIndex = Math.ceil((occupancy / scaleMax) * (heatmapPalette.length - 1));
      return <rect key={`${x},${y}`} x={worldX} y={toSvgY(worldY + cellLength)}
        width={cellWidth} height={cellLength} fill={heatmapPalette[colorIndex]} vectorEffect="non-scaling-stroke">
        <title>{`Cell (${x}, ${y}): ${occupancy} person-seconds`}</title>
      </rect>;
    })}
  </g>;
}

export function BuildingPlan({ building, rooms, selectedRoomId, occupiedFractionByRoom, coverage = [], heatmap, positions }: {
  building: Building; rooms: Room[]; selectedRoomId?: string;
  occupiedFractionByRoom?: ReadonlyMap<string, number | null>;
  coverage?: ClusterSensorConfig[];
  heatmap?: HeatmapGridData;
  positions?: ReadingHistory['positions'];
}) {
  const width = heatmap?.width ?? (building.width > 0 ? building.width : 1);
  const length = heatmap?.length ?? (building.length > 0 ? building.length : 1);
  const mapLabel = heatmap ? 'Top-down occupancy heatmap'
    : positions ? 'Top-down positions map'
      : occupiedFractionByRoom ? 'Top-down room activity map' : 'Top-down centered building plan';
  const drawableRooms = rooms.filter(room => room.width > 0 && room.length > 0);
  const margin = Math.max(width, length) * 0.06;
  const minX = Math.min(-width / 2, ...drawableRooms.map(room => room.x - room.width / 2),
    ...coverage.map(sensor => sensor.x - sensorSpecs[sensor.type].range));
  const maxX = Math.max(width / 2, ...drawableRooms.map(room => room.x + room.width / 2),
    ...coverage.map(sensor => sensor.x + sensorSpecs[sensor.type].range));
  const minY = Math.min(-length / 2, ...drawableRooms.map(room => toSvgY(room.y) - room.length / 2),
    ...coverage.map(sensor => toSvgY(sensor.y) - sensorSpecs[sensor.type].range));
  const maxY = Math.max(length / 2, ...drawableRooms.map(room => toSvgY(room.y) + room.length / 2),
    ...coverage.map(sensor => toSvgY(sensor.y) + sensorSpecs[sensor.type].range));
  const labelSize = Math.max(maxX - minX, maxY - minY) / 25;

  return <div className="plan">
    <svg viewBox={`${minX - margin} ${minY - margin} ${maxX - minX + margin * 2} ${maxY - minY + margin * 2}`}
      role="img" aria-label={mapLabel}>
      <rect x={-width / 2} y={-length / 2} width={width} height={length} fill="#142c40"
        stroke="#7b93a7" strokeDasharray="5 5" vectorEffect="non-scaling-stroke" />
      {heatmap && <HeatmapGrid {...heatmap} />}
      <path d={`M ${-width / 2} 0 H ${width / 2} M 0 ${-length / 2} V ${length / 2}`} fill="none"
        stroke="#516a7d" strokeDasharray="3 5" vectorEffect="non-scaling-stroke"
        pointerEvents={heatmap ? 'none' : undefined} />
      {drawableRooms.map(room => {
        const occupiedFraction = occupiedFractionByRoom?.get(room.id);
        const defaultFill = !occupiedFractionByRoom && room.restricted ? '#574458' : '#25465a';
        const roomFill = occupiedFraction == null ? defaultFill : `hsl(167 49% ${25 + occupiedFraction * 30}%)`;
        const isSelected = selectedRoomId === room.id;
        const centerY = toSvgY(room.y);
        const words = room.name.split(/\s+/);
        const midpoint = Math.ceil(words.length / 2);
        const lines = words.length > 1 ? [words.slice(0, midpoint).join(' '), words.slice(midpoint).join(' ')] : words;
        const longest = Math.max(4, ...lines.map(line => line.length));
        const size = Math.min(labelSize, room.length / (lines.length + 1.25), room.width / (longest * 0.64));
        return <g key={room.id} pointerEvents={heatmap ? 'none' : undefined}>
          <title>{room.name}{occupiedFractionByRoom && (occupiedFraction == null ? ' · No observations' : ` · ${Math.round(occupiedFraction * 100)}% occupied`)}</title>
          <rect x={room.x - room.width / 2} y={centerY - room.length / 2} width={room.width} height={room.length}
            fill={roomFill} fillOpacity={heatmap ? '.16' : undefined}
            stroke={isSelected ? '#8ef5d2' : '#7594a7'} strokeWidth={isSelected ? 2 : 1}
            vectorEffect="non-scaling-stroke" />
          {size >= labelSize * 0.6 && <text fill="white" textAnchor="middle" dominantBaseline="central" fontSize={size}
            stroke={heatmap ? '#142c40' : undefined} strokeWidth={heatmap ? size * .16 : undefined}
            paintOrder={heatmap ? 'stroke' : undefined}>
            {lines.map((line, index) => <tspan key={index} x={room.x}
              y={centerY + (index - (lines.length - 1) / 2) * size * 1.1}>{line}</tspan>)}
          </text>}
        </g>;
      })}
      {coverage.map(sensor => {
        const { color, fov, range, name } = sensorSpecs[sensor.type];
        const originY = toSvgY(sensor.y);
        const start = pointAtYaw(sensor.x, originY, range, sensor.rotation - fov / 2);
        const end = pointAtYaw(sensor.x, originY, range, sensor.rotation + fov / 2);
        return <path key={sensor.type} fill={color} fillOpacity=".24" stroke={color} strokeWidth="1.5"
          vectorEffect="non-scaling-stroke"
          d={`M ${sensor.x} ${originY} L ${start.x} ${start.y} A ${range} ${range} 0 0 1 ${end.x} ${end.y} Z`}>
          <title>{name} · {range} m · {fov}°</title>
        </path>;
      })}
      {coverage[0] && <circle cx={coverage[0].x} cy={toSvgY(coverage[0].y)} r={labelSize * 0.32} fill="#f1f8ff" />}
      <circle cx="0" cy="0" r={labelSize * 0.13} fill="#c2d8e8" pointerEvents={heatmap ? 'none' : undefined} />
      {positions && <g aria-label="Recorded positions" fill="#63f0ce" stroke="#102334" strokeWidth="1.5">
        {positions.map(([x, y], index) => <circle key={index} cx={x} cy={toSvgY(y)} r={labelSize * 0.34}
          vectorEffect="non-scaling-stroke">
          <title>{`(${x}, ${y}) m`}</title>
        </circle>)}
      </g>}
    </svg>
    <div className="plan-caption"><span>Building center (0, 0)</span><span>+x right · +y up · meters</span></div>
  </div>;
}
