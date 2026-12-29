// Re-exports shared photo limits, validation, and encoding used by both the phone page and React talk mode.
export {
  MAX_EDGE,
  MAX_OUTPUT_BYTES,
  MAX_PHOTOS,
  MAX_SOURCE_BYTES,
  encodePhoto,
  isImageId,
  isValidJpegDataUrl,
  readAsDataUrl,
  sameImages,
  validatePhotoFile,
} from "../../../../../../../mobile/photos/rules.js";
