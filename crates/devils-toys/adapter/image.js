export default function image(input, options) {
  const pipeline = {
    rotate() {
      return pipeline;
    },
    resize(size) {
      pipeline.size = size;
      return pipeline;
    },
    webp() {
      return pipeline;
    },
    toFile: async (dest) => native("thumbnail", [input, dest, pipeline.size]),
    metadata: async () => native("image", options.limitInputPixels, input),
    toFormat() {
      return pipeline;
    },
    toBuffer: async () => Buffer.from(native("cleanImage", options.limitInputPixels, input))
  };
  return pipeline;
}
