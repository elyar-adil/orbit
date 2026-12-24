#!/usr/bin/env node
const { parseArgs } = require("node:util");
const fs = require("node:fs");
const path = require("node:path");
const { service, trackedRun } = require("./service.cjs");
const usage = "uwa bot create --name NAME --engine ENGINE [--memory TEXT]\nuwa bot list | get ID | start ID --root DIR --prompt TEXT | stop TASK_ID\nuwa task list | get ID\nuwa session list";
const print = value => process.stdout.write(JSON.stringify(value) + "\n");
async function main() {
  const { positionals: [noun, verb, id, ...rest], values } = parseArgs({
    allowPositionals: true, options: { name: { type: "string" }, engine: { type: "string" }, memory: { type: "string" }, root: { type: "string" }, prompt: { type: "string" }, model: { type: "string" }, help: { type: "boolean" }, json: { type: "boolean" } }
  });
  if (values.help || !noun) { print({ usage }); return; }
  if (rest.length) throw Error(usage);
  const method = noun + "." + verb;
  const allowed = { "bot.create": ["name","engine","memory"], "bot.list": [], "bot.get": [], "bot.start": ["root","prompt","model"], "bot.stop": [], "task.list": [], "task.get": [], "session.list": [] };
  if (!Object.hasOwn(allowed, method) || Object.keys(values).some(k => k !== "json" && !allowed[method].includes(k))) throw Error(usage);
  const requiresId = ["bot.get","bot.start","bot.stop","task.get"].includes(method);
  if (requiresId !== !!id) throw Error(usage);
  if (method === "bot.create") return print(service(method, {name: values.name, agent: values.engine, memory: values.memory }));
  if (method === "bot.stop") return print(service("task.stop", {id}));
  if (method !== "bot.start") return print(service(method, {id}));
  const bot = service("bot.get", {id});
  if (!values.root || !values.prompt?.trim()) throw Error("--root and --prompt are required");
  const root = fs.realpathSync(path.resolve(values.root));
  if (!fs.statSync(root).isDirectory()) throw Error("Workspace is not a directory");
  const prompt = [`Your name is ${bot.name}.`, bot.memory, values.prompt].filter(Boolean).join("\n\n");
  const runner = require("./bots.cjs").runBot;
  await new Promise(resolve => {
    let reply = "";
    const handle = trackedRun({botId:bot.id, agent:bot.agent, root, prompt, model:values.model, origin:"cli"}, event => {
      if (event.text) reply += event.text;
      if (!event.done) return;
      const row = service("task.get", {id:event.taskId});
      print({ ...row, reply, ...(event.error ? { diagnostic: String(event.error) } : {}) });
      if (row.state !== "completed") process.exitCode = 1;
      resolve();
    }, runner);
    // Progress belongs on stderr, stdout is exactly one JSON result.
    process.stderr.write("Task: " + handle.id + "\n");
    process.once("SIGINT", () => handle.kill());
    process.once("SIGTERM", () => handle.kill());
  });
}
main().catch(error => { print({error: error.message}); process.exitCode = 1; });
