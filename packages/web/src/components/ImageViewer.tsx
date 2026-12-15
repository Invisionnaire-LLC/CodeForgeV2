import { lazy, Suspense } from "react";

const ImageViewerDialog = lazy(() =>
  import("./ImageViewerDialog.tsx").then((m) => ({ default: m.ImageViewerDialog })),
);

export interface ImageViewerProps<K = never> {
  src: string | undefined;
  name: string;
  onClose(): void;
  onError?(): void;
  /** The keys of the images shown together, this one's, and how to show another. */
  among?: { keys: readonly K[]; at: K; show(key: K): void };
}

/** One image larger, over the page. Its dialog is fetched the first time an image is opened. */
export function ImageViewer<K>(props: ImageViewerProps<K>) {
  return (
    <Suspense fallback={null}>
      <ImageViewerDialog {...(props as ImageViewerProps)} />
    </Suspense>
  );
}
