import { getBrowserStorage } from "../utils/accountStorage.js";
export function readStorage(key, fallback) {
  try {
    const storage = getBrowserStorage();
    const value = storage?.getItem(key);
    return value ? JSON.parse(value) : fallback;
  } catch {
    return fallback;
  }
}

export function writeStorage(key, value) {
  try {
    getBrowserStorage()?.setItem(key, JSON.stringify(value));
    return true;
  } catch (error) {
    console.warn(`Kaizen localStorage write failed for ${key}`, error);
    return false;
  }
}
