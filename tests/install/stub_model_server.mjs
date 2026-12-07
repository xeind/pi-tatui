// A stand-in model for the install check: an OpenAI-compatible chat endpoint on localhost that
// streams one fixed turn, so stock pi can run a turn with no credentials and no network.
// A prompt gets reasoning text, then one bash call; the call's result gets a short reply.
// A prompt that contains "slow" calls `sleep 8` instead of `sleep 2`, long enough to press Esc.
// A prompt that contains "build" makes three calls at once, for the README's recording.
// Usage: node stub_model_server.mjs <port-file>   (writes the port it listens on to <port-file>)
import { createServer } from "node:http";
import { writeFileSync } from "node:fs";

const wait = (ms) => new Promise((done) => setTimeout(done, ms));
let calls = 0;

function chunk(delta, finish = null) {
  return `data: ${JSON.stringify({ id: "stub", object: "chat.completion.chunk", created: 0, model: "canned", choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
}

async function stream(response, messages) {
  response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
  const last = messages[messages.length - 1];
  if (last?.role === "tool") {
    const asked = messages.filter((message) => message.role === "user").at(-1);
    const reply = JSON.stringify(asked?.content ?? "").includes("build") ? ["The ", "build ", "is ", "ok ", "and ", "12 ", "tests ", "pass."] : ["The ", "command ", "printed ", "done."];
    for (const word of reply) {
      response.write(chunk({ content: word }));
      await wait(150);
    }
    response.write(chunk({}, "stop"));
  } else {
    const prompt = JSON.stringify(last?.content ?? "");
    for (const word of ["Checking ", "what ", "the ", "shell ", "prints ", "first."]) {
      response.write(chunk({ reasoning_content: word }));
      await wait(250);
    }
    const commands = prompt.includes("build")
      ? ["ls -la", "sleep 3; echo build ok", "sleep 2; echo 12 tests passed"]
      : [prompt.includes("slow") ? "sleep 8; echo done" : "sleep 2; echo done"];
    const tool_calls = commands.map((command, index) => {
      calls += 1;
      return { index, id: `call_${calls}`, type: "function", function: { name: "bash", arguments: JSON.stringify({ command }) } };
    });
    response.write(chunk({ tool_calls }));
    response.write(chunk({}, "tool_calls"));
  }
  response.write(`data: ${JSON.stringify({ id: "stub", object: "chat.completion.chunk", created: 0, model: "canned", choices: [], usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 } })}\n\n`);
  response.end("data: [DONE]\n\n");
}

const server = createServer((request, response) => {
  if (request.method === "GET" && request.url?.endsWith("/models")) {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ object: "list", data: [{ id: "canned", object: "model" }] }));
    return;
  }
  let body = "";
  request.on("data", (part) => (body += part));
  request.on("end", () => {
    let messages = [];
    try {
      messages = JSON.parse(body).messages ?? [];
    } catch {}
    stream(response, messages).catch(() => response.destroy());
  });
});

server.listen(0, "127.0.0.1", () => writeFileSync(process.argv[2], String(server.address().port)));
