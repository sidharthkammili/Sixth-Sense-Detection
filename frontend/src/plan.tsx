import type { Building, Cluster, ClusterSensorConfig, Room, Sensor } from '@ssd/contracts';

export const sensorSpecs = {
  mmwave: { name: 'C4001 presence', range: 2.4, fov: 180, color: '#42b8a5' },
  thermal: { name: 'MLX90640 thermal', range: 3.5, fov: 99, color: '#e6a94a' },
  husky: { name: 'HuskyLens camera', range: 9, fov: 60, color: '#8baeff' },
} satisfies Record<Sensor['type'], { name: string; range: number; fov: number; color: string }>;

export type Pose = Pick<Sensor, 'x' | 'y' | 'z' | 'pitch' | 'rotation'>;

export function sharedPose(cluster?: Cluster) {
  const first = cluster?.sensors[0];
  if (!first) return undefined;
  return cluster?.sensors.every(sensor =>
    sensor.x === first.x && sensor.y === first.y && sensor.z === first.z &&
    sensor.pitch === first.pitch && sensor.rotation === first.rotation) ? first : undefined;
}

function polar(x: number, y: number, radius: number, heading: number) {
  const angle = heading * Math.PI / 180;
  return { x: x + radius * Math.sin(angle), y: y - radius * Math.cos(angle) };
}

export function Plan({ building, rooms, selected, activity, coverage = [] }: {
  building: Building; rooms: Room[]; selected?: string;
  activity?: ReadonlyMap<string, number | null>;
  coverage?: ClusterSensorConfig[];
}) {
  const width = Math.max(1, building.width);
  const length = Math.max(1, building.length);
  const drawable = rooms.filter(room => room.width > 0 && room.length > 0);
  const margin = Math.max(width, length) * 0.06;
  const minX = Math.min(-width / 2, ...drawable.map(room => room.x - room.width / 2),
    ...coverage.map(sensor => sensor.x - sensorSpecs[sensor.type].range));
  const maxX = Math.max(width / 2, ...drawable.map(room => room.x + room.width / 2),
    ...coverage.map(sensor => sensor.x + sensorSpecs[sensor.type].range));
  const minY = Math.min(-length / 2, ...drawable.map(room => -room.y - room.length / 2),
    ...coverage.map(sensor => -sensor.y - sensorSpecs[sensor.type].range));
  const maxY = Math.max(length / 2, ...drawable.map(room => -room.y + room.length / 2),
    ...coverage.map(sensor => -sensor.y + sensorSpecs[sensor.type].range));
  const labelSize = Math.max(maxX - minX, maxY - minY) / 25;

  return <div className="plan">
    <svg viewBox={`${minX - margin} ${minY - margin} ${maxX - minX + margin * 2} ${maxY - minY + margin * 2}`}
      role="img" aria-label={activity ? 'Top-down room activity map' : 'Top-down centered building plan'}>
      <rect x={-width / 2} y={-length / 2} width={width} height={length} fill="#142c40"
        stroke="#7b93a7" strokeDasharray="5 5" vectorEffect="non-scaling-stroke" />
      <path d={`M ${-width / 2} 0 H ${width / 2} M 0 ${-length / 2} V ${length / 2}`} fill="none"
        stroke="#516a7d" strokeDasharray="3 5" vectorEffect="non-scaling-stroke" />
      {drawable.map(room => {
        const fraction = activity?.get(room.id);
        const active = selected === room.id;
        const words = room.name.split(/\s+/);
        const midpoint = Math.ceil(words.length / 2);
        const lines = words.length > 1 ? [words.slice(0, midpoint).join(' '), words.slice(midpoint).join(' ')] : words;
        const longest = Math.max(4, ...lines.map(line => line.length));
        const size = Math.min(labelSize, room.length / (lines.length + 1.25), room.width / (longest * 0.64));
        return <g key={room.id}>
          <title>{room.name}{activity && (fraction == null ? ' · No observations' : ` · ${Math.round(fraction * 100)}% occupied`)}</title>
          <rect x={room.x - room.width / 2} y={-room.y - room.length / 2} width={room.width} height={room.length}
            fill={fraction == null ? (!activity && room.restricted ? '#574458' : '#25465a') : `hsl(167 49% ${25 + fraction * 30}%)`}
            stroke={active ? '#8ef5d2' : '#7594a7'} strokeWidth={active ? 2 : 1} vectorEffect="non-scaling-stroke" />
          {size >= labelSize * 0.6 && <text fill="white" textAnchor="middle" dominantBaseline="central" fontSize={size}>
            {lines.map((line, index) => <tspan key={index} x={room.x}
              y={-room.y + (index - (lines.length - 1) / 2) * size * 1.1}>{line}</tspan>)}
          </text>}
        </g>;
      })}
      {coverage.map(sensor => {
        const { color, fov, range, name } = sensorSpecs[sensor.type];
        const start = polar(sensor.x, -sensor.y, range, sensor.rotation - fov / 2);
        const end = polar(sensor.x, -sensor.y, range, sensor.rotation + fov / 2);
        return <path key={sensor.type} fill={color} fillOpacity=".24" stroke={color} strokeWidth="1.5"
          vectorEffect="non-scaling-stroke"
          d={`M ${sensor.x} ${-sensor.y} L ${start.x} ${start.y} A ${range} ${range} 0 0 1 ${end.x} ${end.y} Z`}>
          <title>{name} · {range} m · {fov}°</title>
        </path>;
      })}
      {coverage[0] && <circle cx={coverage[0].x} cy={-coverage[0].y} r={labelSize * 0.32} fill="#f1f8ff" />}
      <circle cx="0" cy="0" r={labelSize * 0.13} fill="#c2d8e8" />
    </svg>
    <div className="plan-caption"><span>Building center (0, 0)</span><span>+x right · +y up · meters</span></div>
  </div>;
}
