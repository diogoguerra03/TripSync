// Expo's default configuration. The one addition is the map worker (see scripts/map-worker.js).
const { getDefaultConfig } = require('expo/metro-config');

const { copyMapWorker } = require('./scripts/map-worker');

copyMapWorker(__dirname);

module.exports = getDefaultConfig(__dirname);
