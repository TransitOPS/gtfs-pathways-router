// @ts-check

/**
 * @param {number} a
 * @returns {number}
 */
function p2(a) {
  return a * a;
}

/**
 * @param {number} degrees
 * @returns {number}
 */
function toRadians(degrees) {
  return degrees * Math.PI / 180.0;
}

/**
 * @param {number} lat1
 * @param {number} lon1
 * @param {number} lat2
 * @param {number} lon2
 * @returns {number}
 */
export function distance(lat1, lon1, lat2, lon2) {
  const lat1rad = lat1 * Math.PI / 180.0;
  const lat2rad = lat2 * Math.PI / 180.0;
  const deltaLat = (lat2 - lat1) * Math.PI / 180.0;
  const deltaLon = (lon2 - lon1) * Math.PI / 180.0;
  const a = p2(Math.sin(deltaLat / 2.0)) + Math.cos(lat1rad) * Math.cos(lat2rad) * p2(Math.sin(deltaLon / 2.0));
  const c = 2.0 * Math.atan2(Math.sqrt(a), Math.sqrt(1.0 - a));
  return 6371.01 * 1000.0 * c;
}

/**
 * @param {number} lat1
 * @param {number} lon1
 * @param {number} lat2
 * @param {number} lon2
 * @returns {number}
 */
export function directionAngle(lat1, lon1, lat2, lon2) {
  const cosLat = Math.cos(toRadians((lat1 + lat2) / 2.0));
  const deltaY = lat2 - lat1;
  const deltaX = (lon2 - lon1) * cosLat;
  if (Math.abs(deltaX) < 1.0e-10 && Math.abs(deltaY) < 1.0e-10) {
    return Math.PI;
  }
  return Math.atan2(deltaX, deltaY) * 180.0 / Math.PI * Math.PI / 180.0;
}
