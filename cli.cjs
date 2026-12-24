#!/usr/bin/env node
const { parseArgs } = require("node:util");
const fs = require("node:fs");
const path = require("node:path");
const { service, trackedRun } = require("./service.cjs");
const botContext = Object.hasOwn(process.env,"UWA_BOT_TOKEN") ? {credential:process.env.UWA_BOT_TOKEN} : {};
const request = (method,data) => service(method,data,botContext);
const usage = "uwa bot create --name NAME --engine ENGINE [--memory TEXT] [--role ROLE]\nuwa bot list | get ID | discover | whoami | start ID --root DIR --prompt TEXT | stop TASK_ID\nuwa task list | get ID\nuwa session list\nuwa message send BOT_ID --body TEXT --key UNIQUE_KEY | inbox | list | get ID | ack ID | fail ID --reason TEXT";
const print = value => process.stdout.write(JSON.stringify(value) + "\n");
async function main() {
  const { positionals: [noun, verb, id, ...rest], values } = parseArgs({
    allowPositionals: true, options: { name: { type: "string" }, engine: { type: "string" }, memory: { type: "string" }, role: { type: "string" }, body:{type:"string"}, key:{type:"string"}, reason:{type:"string"}, root: { type: "string" }, prompt: { type: "string" }, model: { type: "string" }, help: { type: "boolean" }, json: { type: "boolean" } }
  });
  if (values.help || !noun) { print({ usage }); return; }
  if (rest.length) throw Error(usage);
  const method = noun + "." + verb;
  const allowed = { "bot.create": ["name","engine","memory","role"], "bot.list": [], "bot.get": [], "bot.discover": [], "bot.whoami": [], "bot.start": ["root","prompt","model"], "bot.stop": [], "task.list": [], "task.get": [], "session.list": [], "message.send":["body","key"], "message.inbox":[], "message.list":[], "message.get":[], "message.ack":[], "message.fail":["reason"] };
  if (!Object.hasOwn(allowed, method) || Object.keys(values).some(k => k !== "json" && !allowed[method].includes(k))) throw Error(usage);
  const requiresId = ["bot.get","bot.start","bot.stop","task.get","message.send","message.get","message.ack","message.fail"].includes(method);
  if (requiresId !== !!id) throw Error(usage);
  if (method === "message.send") return print(request(method,{recipientId:id,body:values.body,key:values.key}));
  if (method === "message.fail") return print(request(method,{id,reason:values.reason}));
  if (method === "bot.create") return print(request(method, {name: values.name, agent: values.engine, memory: values.memory, role:values.role }));
  if (method === "bot.stop") return print(request("task.stop", {id}));
  if (method !== "bot.start") return print(request(method, {id}));
  const bot = request("bot.get", {id});
  if (!values.root || !values.prompt?.trim()) throw Error("--root and --prompt are required");
  const root = fs.realpathSync(path.resolve(values.root));
  if (!fs.statSync(root).isDirectory()) throw Error("Workspace is not a directory");
  const prompt = [`Your name is ${bot.name}.`, bot.role ? "Role: " + bot.role : "", bot.memory, values.prompt].filter(Boolean).join("\n\n");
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
