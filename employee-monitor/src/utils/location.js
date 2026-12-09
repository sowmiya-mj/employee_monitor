// Location helpers for attendance and client visit check-in

const EARTH_RADIUS_METERS = 6371000;

function toRadians(degrees) {
  return (degrees * Math.PI) / 180;
}

// Haversine formula: distance in meters between two lat/long points
export function getDistanceMeters(lat1, lon1, lat2, lon2) {
  const dLat = toRadians(lat2 - lat1);
  const dLon = toRadians(lon2 - lon1);

  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(lat1)) * Math.cos(toRadians(lat2)) * Math.sin(dLon / 2) ** 2;

  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(EARTH_RADIUS_METERS * c);
}

// Read the current GPS position from the browser.
// Resolves with { latitude, longitude, accuracy } or rejects with a readable message.
export function getCurrentPosition() {
  return new Promise((resolve, reject) => {
    if (!("geolocation" in navigator)) {
      reject(new Error("This browser does not support location"));
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (position) => {
        resolve({
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          accuracy: Math.round(position.coords.accuracy),
        });
      },
      (error) => {
        if (error.code === error.PERMISSION_DENIED) {
          reject(new Error("Location permission denied. Allow location and try again"));
        } else if (error.code === error.TIMEOUT) {
          reject(new Error("Location request timed out. Try again"));
        } else {
          reject(new Error("Could not get your location. Try again"));
        }
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
    );
  });
}

// Check if a position is inside the allowed radius of a target place.
// target = { latitude, longitude, radiusMeters }
// Returns { allowed, distanceMeters }
export function checkWithinRadius(position, target) {
  const distanceMeters = getDistanceMeters(
    position.latitude,
    position.longitude,
    target.latitude,
    target.longitude
  );

  return {
    allowed: distanceMeters <= target.radiusMeters,
    distanceMeters,
  };
}

// Simulated location is allowed only when VITE_ALLOW_SIMULATED=true in .env
export const ALLOW_SIMULATED = import.meta.env.VITE_ALLOW_SIMULATED === "true";

// TESTING ONLY: fake a position near the target so check-in can be tested from home.
// // Remove this when the real backend is connected.
export function getSimulatedPosition(target, offsetMeters = 20) {
  // About 0.000009 degrees of latitude is 1 meter
  return {
    latitude: target.latitude + offsetMeters * 0.000009,
    longitude: target.longitude,
    accuracy: 10,
  };
}