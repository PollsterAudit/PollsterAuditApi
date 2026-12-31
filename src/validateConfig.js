import { getCountryIds, loadConfig } from "./config.js";

// Throws an error if there's anything wrong
getCountryIds().forEach(id => loadConfig(id));
