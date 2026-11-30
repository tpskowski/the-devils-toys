import "multer";

declare module "multer" {
  interface Options {
    /** Fallback charset for multipart parameters such as filenames without an explicit charset. */
    defParamCharset?: string;
  }
}
