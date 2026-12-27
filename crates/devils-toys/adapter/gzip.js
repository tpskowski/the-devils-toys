export const gunzipSync = (bytes, { maxOutputLength }) => native("gunzip", maxOutputLength, bytes);
