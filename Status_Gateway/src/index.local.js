// Entry point of the local deployment (wrangler.local.toml).
// ./devices.local.js is git-ignored: copy devices.example.js to create it.
import DEVICES from "./devices.local.js";
import { createHandler } from "./handler.js";

export default createHandler(DEVICES);
