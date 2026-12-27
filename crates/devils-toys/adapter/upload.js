import fs from "./fs.js";
import path from "./path.js";
// Axum streams each upload to a private temporary file with the declared cap.
// Only after the route's auth gates pass may the existing handler claim it.
class MulterError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}
function call(callback, req, file) {
  if (typeof callback !== "function") return callback;
  let result;
  callback(req, file, (error, value) => {
    if (error) throw error;
    result = value;
  });
  return result;
}
function multer({ storage, limits, fileFilter }) {
  return {
    single(field) {
      function upload(req, res, next) {
        if (req.uploadError) throw new MulterError(req.uploadError);
        const file = req.upload;
        if (!file) return next();
        if (fileFilter && !call(fileFilter, req, file)) return next();
        if (storage) {
          const destination = call(storage.destination, req, file);
          const filename = call(storage.filename, req, file);
          const target = path.join(destination, filename);
          fs.renameSync(file.path, target);
          Object.assign(file, { path: target, filename, destination });
        } else {
          file.buffer = fs.readFileSync(file.path);
        }
        req.file = file;
        return next();
      }
      return Object.assign(upload, { upload: { field, limit: limits.fileSize, maxFields: limits.fields } });
    }
  };
}
multer.MulterError = MulterError;
multer.memoryStorage = () => null;
multer.diskStorage = (value) => value;
export default multer;
