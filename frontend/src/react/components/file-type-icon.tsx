import { cn } from "@/react/lib/utils";
import { fileIconAssets, fileIconKind } from "@/utils/fileIcon";

const assets = import.meta.glob<string>("../../assets/file-icons/*.{svg,png}", {
  eager: true, query: "?url", import: "default",
});
const assetURL = (file: string) => assets[`../../assets/file-icons/${file}`];

/** Decorative only: the filename remains the row's accessible name. */
export function FileTypeIcon({ name, isDir = false }: { name: string; isDir?: boolean }) {
  const kind = fileIconKind(name, isDir);
  if (kind === "folder") {
    return (
      <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 shrink-0" aria-hidden="true" focusable="false">
        <path fill="var(--color-chart-1)" d="M10 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2h-8l-2-2z" />
      </svg>
    );
  }
  const asset = fileIconAssets[kind];
  return (
    <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center" aria-hidden="true">
      <img src={assetURL(asset.light ?? asset.file)} alt="" draggable={false} className={cn("h-full w-full object-contain", asset.light && "[html.dark_&]:hidden")} />
      {asset.light && <img src={assetURL(asset.file)} alt="" draggable={false} className="hidden [html.dark_&]:block h-full w-full object-contain" />}
    </span>
  );
}
