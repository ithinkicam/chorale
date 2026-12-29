import { answering, apart } from "../index/api.js";

export const readApart = () => apart(new URL("read.js", import.meta.url), "--json");

/**
 * The projects Cami keeps outside this repository. A request says nothing but
 * who is asking, and `granted` checks its host, login and grant every time.
 */
export const ownApi = ({ granted, read = readApart }) =>
  answering({ granted, read, trouble: "Projects kept elsewhere couldn’t be read. To see why, run: node return/own/read.js" });
