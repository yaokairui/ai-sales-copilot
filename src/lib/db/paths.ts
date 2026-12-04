import { join, resolve } from "node:path";
import { isPublicDemo } from "../customer/app-mode";

const STORAGE_KEY = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\.webp$/;

export function dataDirectory() {
  const directory = resolve(/* turbopackIgnore: true */ process.env.DATA_DIR?.trim() || "data");
  return isPublicDemo() ? join(directory, "public-demo") : directory;
}

export function databaseFile() {
  return join(dataDirectory(), "studio.sqlite");
}

export function uploadsDirectory(directory = dataDirectory()) {
  return join(directory, "uploads");
}

export function assetPath(storageKey: string, directory = uploadsDirectory()) {
  if (!STORAGE_KEY.test(storageKey)) throw new Error("Invalid asset storage key");
  return join(directory, storageKey);
}

export function stagedAssetKey(filename: string) {
  const match = /^(.+\.webp)\.[\da-f-]{36}\.deleting$/.exec(filename);
  const storageKey = match?.[1];
  return storageKey && STORAGE_KEY.test(storageKey) ? storageKey : undefined;
}
