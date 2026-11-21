/** One captured image (TSD-03 section 4). `scale` is undefined for a zoom image. */
export interface StoredImage {
  tabId: number;
  mimeType: string;
  base64: string;
  width: number;
  height: number;
  scale: number | undefined;
  createdAt: number;
}

/** Number of images the store keeps. */
export const SCREENSHOT_STORE_SIZE = 50;

/** LRU store of captured images by `imageId` (TSD-03 section 4). Ids are `img_<n>`. */
export class ScreenshotStore {
  private readonly images = new Map<string, StoredImage>();
  private next = 1;

  constructor(private readonly size = SCREENSHOT_STORE_SIZE) {}

  /** Store the image and return its new id. The least recently used entry goes when full. */
  add(image: StoredImage): string {
    const id = `img_${this.next++}`;
    this.images.set(id, image);
    if (this.images.size > this.size) {
      const oldest = this.images.keys().next().value as string;
      this.images.delete(oldest);
    }
    return id;
  }

  /** The image, or undefined if the id is unknown or evicted. A read marks it as recently used. */
  get(id: string): StoredImage | undefined {
    const image = this.images.get(id);
    if (image) {
      this.images.delete(id);
      this.images.set(id, image);
    }
    return image;
  }
}

/** The store of this server process. `upload_image` and `gif_creator` read from it. */
export const screenshots = new ScreenshotStore();
