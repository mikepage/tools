// @mikepage/tools: the tools as a library. Each tool exports its `parse`,
// `run` and views; pages/ and routes/ serve them.

export * as Tool from "./tools/Tool.ts"
export { tools } from "./tools/index.ts"
export { runTool } from "./app/handler.ts"
