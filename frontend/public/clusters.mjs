export const SENSOR_TYPES = ['mmwave', 'husky', 'thermal'];

export function sensorPose(sensor) {
  const pose = { type: sensor.type, x: Number(sensor.x), y: Number(sensor.y), rotation: Number(sensor.rotation) };
  if (!SENSOR_TYPES.includes(pose.type)) throw new Error('Choose mmwave, husky, or thermal.');
  for (const axis of ['x', 'y']) {
    if (sensor[axis] === '' || sensor[axis] == null || !Number.isFinite(pose[axis]) || pose[axis] < 0 || pose[axis] > 1) throw new Error('Sensor coordinates must be between 0 and 1 within its room.');
  }
  if (sensor.rotation === '' || sensor.rotation == null || !Number.isFinite(pose.rotation) || pose.rotation < 0 || pose.rotation >= 360) throw new Error('Rotation must be at least 0 and less than 360.');
  return pose;
}

// Cluster PATCH is a complete active roster. Omitted types become disabled.
export function clusterPayload(roomId, sensors, identifier) {
  if (!roomId) throw new Error('Choose a room for the entire cluster.');
  if (!sensors.length) throw new Error('Select at least one sensor.');
  const poses = sensors.map(sensorPose);
  if (new Set(poses.map(sensor => sensor.type)).size !== poses.length) throw new Error('Each sensor type can occur only once in a cluster.');
  const payload = { room_id: roomId, sensors: poses };
  if (identifier !== undefined) {
    if (!identifier.trim() || identifier.trim().length > 100) throw new Error('Enter a cluster identifier of 1–100 characters.');
    payload.cluster_identifier = identifier.trim();
  }
  return payload;
}

export function clusterVersion(cluster) {
  return JSON.stringify({ room_id: cluster.room_id, sensors: cluster.sensors.map(sensor => ({ id: sensor.id, type: sensor.type, x: sensor.x, y: sensor.y, rotation: sensor.rotation })).sort((a, b) => a.type.localeCompare(b.type)) });
}

export function roomsWithClusters(rooms, clusters) {
  return rooms.map(room => ({ ...room, sensors: clusters.filter(cluster => cluster.room_id === room.id).flatMap(cluster => cluster.sensors.map(sensor => ({ ...sensor, cluster_id: cluster.id }))) }));
}
