import { joinDirAndName, splitParentAndName } from "../api/dufsClient";

export interface SearchHitReveal {
  entryPath: string;
  parentHref: string;
  targetName: string;
}

export function resolveSearchHitReveal(searchRootDir: string, hitName: string): SearchHitReveal {
  const entryPath = joinDirAndName(searchRootDir, hitName);
  const { parentHref, name: targetName } = splitParentAndName(entryPath);
  return {
    entryPath,
    parentHref,
    targetName,
  };
}
