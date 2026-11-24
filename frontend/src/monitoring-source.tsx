import { DataSourceSchema } from '@ssd/contracts';
import type { DataSource } from '@ssd/contracts';
import { Field } from './ui';

const sourceLabels = {
  physical: 'Physical sensors',
  isaacsim: 'Isaac Sim',
  demo: 'Demo readings',
} satisfies Record<DataSource, string>;

export function MonitoringSource({ source, onChange }: {
  source: DataSource; onChange: (source: DataSource) => void;
}) {
  return <Field label="Monitoring source">
    <select value={source} onChange={event => onChange(DataSourceSchema.parse(event.target.value))}>
      {Object.entries(sourceLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
    </select>
  </Field>;
}
