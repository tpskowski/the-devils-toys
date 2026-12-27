export default {
  hash: async (text, cost) => native("hash", [text, cost]),
  compare: async (text, hash) => native("verify", [text, hash])
};
