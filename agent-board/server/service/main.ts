import { readFileSync } from "node:fs";
import { boardServer, clientsSchema } from "./http";
import { importBoard, openBoard } from "./store";
import { hostSchema } from "../../shared/sync";

process.umask(0o077);
const [command, file, serverId] = process.argv.slice(2);
const clients = clientsSchema.parse(JSON.parse(readFileSync("clients.json", "utf8")));
const store = openBoard("board.sqlite");
if (command === "import") {
  const host = hostSchema.parse(clients.find(client => client.serverId === serverId));
  const values = importBoard(JSON.parse(readFileSync(file, "utf8")), host);
  store.seed(values);
  store.close();
  console.log("Verified import", {
    cards: values.cards.length, archived: values.cards.filter(card => card.archivedAt).length,
    runs: values.cards.flatMap(card => card.runs).length, notes: Object.keys(values.cardNotes).length,
    gates: Object.keys(values.manualGates).length,
  });
} else if (command === "serve") {
  store.read();
  boardServer(store, clients).listen(Number(process.env.PORT ?? 48261), "127.0.0.1");
} else {
  throw new Error("Use import <board.json> <source-server-id> or serve");
}
