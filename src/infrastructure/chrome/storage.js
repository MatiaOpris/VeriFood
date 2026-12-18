/**
 * Chrome Storage infrastructure adapter (injectable for Node unit tests).
 */

export function createChromeStorageAdapter(area) {
  return {
    async get(key) {
      if (typeof chrome !== 'undefined' && chrome.storage?.[area]) {
        const res = await chrome.storage[area].get(key);
        return res[key];
      }
      return undefined;
    },
    async set(key, value) {
      if (typeof chrome !== 'undefined' && chrome.storage?.[area]) {
        await chrome.storage[area].set({ [key]: value });
      }
    }
  };
}
