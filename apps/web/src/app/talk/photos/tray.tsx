import { useRef } from "react";
import { ImagePlusIcon, XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { MAX_PHOTOS } from "./encode.js";
import "./photos.css";

type AttachButtonProps = {
  disabled: boolean;
  count: number;
  onSelect: (files: File[]) => void;
};

/** Accessible photo picker button paired with a hidden multiple-image file input. */
export function AttachButton({ disabled, count, onSelect }: AttachButtonProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const full = count >= MAX_PHOTOS;
  return (
    <>
      <input
        ref={inputRef}
        type="file"
        multiple
        accept="image/*"
        tabIndex={-1}
        aria-hidden="true"
        className="chorale-photos-input"
        data-slot="photo-input"
        onChange={(event) => {
          const files = event.target.files ? [...event.target.files] : [];
          event.target.value = "";
          if (files.length) onSelect(files);
        }}
      />
      <Button
        type="button"
        variant="outline"
        className="h-auto min-h-[44px] min-w-[44px] px-[10px]"
        disabled={disabled || full}
        aria-label={count ? `Attach photo (${count} of ${MAX_PHOTOS} attached)` : "Attach photo"}
        onClick={() => inputRef.current?.click()}
      >
        <ImagePlusIcon className="size-[22px]" aria-hidden="true" />
      </Button>
    </>
  );
}

type PhotoTrayProps = {
  images: string[];
  disabled: boolean;
  onRemove: (index: number) => void;
};

/** Preview tray for attached composer photos with keyboard-accessible removal. */
export function PhotoTray({ images, disabled, onRemove }: PhotoTrayProps) {
  if (!images.length) return null;
  return (
    <div role="list" aria-label="Attached photos" data-slot="photo-tray" className="chorale-photos-tray">
      {images.map((src, index) => (
        <div role="listitem" key={`${index}-${src.slice(-16)}`}>
          <button
            type="button"
            disabled={disabled}
            aria-label={`Remove image ${index + 1}`}
            className="chorale-photos-item"
            onClick={() => onRemove(index)}
          >
            <img alt="" src={src} className="chorale-photos-thumb" />
            <span aria-hidden="true" className="chorale-photos-remove">
              <XIcon className="size-3.5" />
            </span>
          </button>
        </div>
      ))}
    </div>
  );
}
