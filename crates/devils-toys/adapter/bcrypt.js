export default {
  hash: (text, cost) => deferWork("hash", [text, cost]),
  compare: (text, hash) => deferWork("verify", [text, hash])
};
