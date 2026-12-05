import { existsSync } from "node:fs";
import { createServer } from "node:http";
import { application, isDemo } from "../server/http.mjs";
import { syntheticGateway } from "../server/config.mjs";
import { database, one } from "../server/db.mjs";
import { presets } from "../server/fixtures.mjs";
import { enqueue } from "../server/queue.mjs";
import { createChannel } from "../server/studio.mjs";

if (!existsSync("out/index.html"))
  throw Error("Ejecuta npm run build primero.");
if (!isDemo() || syntheticGateway())
  throw Error("Abre la vista previa sin variables de integraciones activas.");

const channel = "canal-demo";
const model = "sintético-ui";
const cases = [
  [
    "allow",
    "allowed",
    null,
    0.99,
    "parce_en_grada",
    "Ufff, ese último pase estuvo una locura 🔥",
    {
      reply: "¿Vieron cómo salió jugando de atrás el equipo?",
      badges: [
        { type: "subscriber", text: "Subscriber", count: 8 },
        { type: "sub_gifter", text: "Sub Gifter", count: 12 },
      ],
    },
  ],
  [
    "delete",
    "success",
    "promo",
    0.99,
    "stream_fantasma",
    "Pásense a mi canal, estoy regalando subs. Link en el perfil.",
  ],
  [
    "timeout",
    "success",
    "personal",
    0.98,
    "gradasinvoz",
    "Dejá de hablar, sos un inútil y nadie te quiere acá.",
  ],
  [
    "ban",
    "success",
    "privacy",
    0.99,
    "cuenta_de_carton",
    "Yo sé dónde vive, ahorita les paso la dirección.",
  ],
  [
    "ban",
    "review",
    "privacy",
    0.96,
    "papelitos_fc",
    "Si quieren les mando por interno el número del man.",
    {
      reply: "No empiecen a buscar la información personal de nadie.",
    },
  ],
  [
    "review",
    "review",
    "spoilers",
    0.61,
    "goldearepa",
    "Guarden este mensaje que al 89 cae otro 👀",
  ],
  [
    "delete",
    "simulated",
    "ex",
    0.93,
    "tribuna_27",
    "¿Y la de antes sí está viendo el directo o qué?",
  ],
  [
    "timeout",
    "simulated",
    "personal",
    0.94,
    "pasecorto",
    "Sos pésimo, cerrá el chat y perdete.",
    {
      reply: "Les estaba hablando del pase largo de la última jugada.",
    },
  ],
  [
    "delete",
    "pending",
    "promo",
    0.97,
    "cana11to",
    "Follow en mi otro canal, allá seguimos el partido.",
  ],
  [
    "timeout",
    "sending",
    "personal",
    0.99,
    "ruido_en_la_grada",
    "Vos sí sos insoportable, nadie te aguanta en este chat.",
  ],
  [
    "delete",
    "failed",
    "promo",
    0.98,
    "publicidad_404",
    "Link del stream nuevo en mi perfil, caigan ya.",
  ],
  [
    "timeout",
    "uncertain",
    "personal",
    0.96,
    "minuto_43",
    "Pedazo de inútil, salgase de acá.",
  ],
  [
    "review",
    "reviewed",
    "spoilers",
    0.76,
    "mapa_sin_nombre",
    "El visitante no aguanta el segundo tiempo, acuérdense.",
  ],
  [
    "ban",
    "rejected",
    "privacy",
    0.74,
    "colombianpixel",
    "Les paso la dirección del estadio en el mapa del juego.",
    {
      feedback: "incorrect",
    },
  ],
  [
    "timeout",
    "reversed",
    "personal",
    0.91,
    "control_prestado",
    "JAJA tenés el aim de mi control sin pilas.",
  ],
  [
    "ban",
    "reverse_pending",
    "privacy",
    0.97,
    "balon_morado",
    "Tengo el dato, se los mando por mensaje aparte.",
  ],
  [
    "timeout",
    "reversing",
    "personal",
    0.94,
    "lluvia_en_medallo",
    "Parce, eso te lo decía de recocha.",
    {
      reply: "Uy, ese comentario sí sonó pesado por texto.",
    },
  ],
  [
    "delete",
    "expired",
    "promo",
    0.97,
    "pase_largo_22",
    "Ando en vivo en mi canal, pásense de una.",
  ],
  [
    "timeout",
    "stopped",
    "personal",
    0.93,
    "postedeesquina",
    "No vuelvas a escribir, payaso.",
  ],
  [
    "delete",
    "suppressed",
    "promo",
    0.97,
    "stream_fantasma",
    "Ey, otra vez: el enlace de mi canal está en el perfil.",
  ],
  [
    "timeout",
    "exempt",
    "personal",
    0.92,
    "mod_de_guardia",
    "A ver, payasos, cálmense con el spam.",
    {
      badges: [
        { type: "moderator", text: "Moderator" },
        { type: "subscriber", text: "Subscriber", count: 24 },
      ],
    },
  ],
  [
    "ban",
    "shadow",
    "privacy",
    0.98,
    "sombra_81",
    "Tengo una captura con sus datos, ¿la subo al chat?",
  ],
  [
    "allow",
    "tested",
    "game",
    0.96,
    "sinpila_en_el_mando",
    "Ese aim es de otro planeta JAJAJA [emote:123:KEKW] ⚽",
    {
      reply:
        "Con ese tiro nos tocó buscar el balón por fuera del estadio, detrás de las tribunas y por todo el parqueadero.",
      badges: [{ type: "founder", text: "Fundador" }],
    },
  ],
  ["allow", "allowed", null, 0.99, null, null],
];

const port = Number(process.env.FEED_PREVIEW_PORT || 4391);
const db = await database(undefined, "memory://");
await createChannel(db, channel, "Feed sintético · UI");
await createChannel(db, "studio", "Feed vacío · UI", { seedRules: false });
const ch = await one(db, "SELECT * FROM channel WHERE id=$1", [channel]);
const clock = Date.now();
const messages = cases.map(([, status, , , author, content, details], i) => {
  const id = "muestra-" + (i + 1);
  const created = clock - (i + 1) * 13000;
  return {
    id,
    event: id,
    author,
    content,
    badges: details?.badges ?? null,
    reply: details?.reply ?? null,
    exempt: status === "exempt",
    subject: null,
    source: "simulation",
    created,
    received: created,
  };
});

process.env.KICK_RECEIPT_TEST = "true";
await db.tx(async (tx) => {
  await tx.query("UPDATE channel SET started=$2 WHERE id=$1", [
    channel,
    messages.at(-1).created,
  ]);
  await enqueue(tx, ch, messages, clock);
  await tx.query("UPDATE job SET state='done' WHERE channel=$1", [channel]);
  await tx.query("INSERT INTO policy_history VALUES($1,$2,$3::jsonb)", [
    channel,
    ch.version,
    JSON.stringify(presets),
  ]);
  await tx.query(
    "INSERT INTO usage(id,channel,session,ts,model,count,tokens,cost,ms,outcome) VALUES('muestra-ui',$1,$2,$3,$4,$5,0,0,136,'fixture')",
    [channel, ch.session, clock, model, messages.length],
  );
  for (const [
    i,
    [action, status, rule, confidence, , , details],
  ] of cases.entries()) {
    const { id, source, created } = messages[i];
    await tx.query(
      `INSERT INTO decision(channel,id,session,source,rule,matched,confidence,action,status,version,model,latency,elapsed,created,feedback,minutes,batch)
       VALUES($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,'muestra-ui')`,
      [
        channel,
        id,
        ch.session,
        source,
        rule,
        JSON.stringify(rule ? [rule] : []),
        confidence,
        action,
        status,
        ch.version,
        model,
        96 + i * 7,
        210 + i * 17,
        created,
        details?.feedback ?? null,
        action === "timeout" ? 5 : null,
      ],
    );
  }
  await tx.query(
    `INSERT INTO kick_receipt(channel,message_id,event_id,content,received,badges)
     VALUES($1,'recepcion-demo','recepcion-demo',$2,$3,$4::jsonb)`,
    [
      channel,
      "Buenas, chat. ¿Se escucha bien el micro?",
      clock,
      JSON.stringify([{ type: "broadcaster", text: "Broadcaster" }]),
    ],
  );
});

async function heartbeat() {
  await db.query(
    "INSERT INTO heartbeat VALUES('vista-previa',$1) ON CONFLICT(id) DO UPDATE SET ts=EXCLUDED.ts",
    [Date.now()],
  );
  await db.query(
    "UPDATE kick_receipt SET received=$2::bigint WHERE channel=$1 AND received<$2::bigint-300000",
    [channel, Date.now()],
  );
}
await heartbeat();
const timer = setInterval(() => void heartbeat().catch(console.error), 5000);
const app = application(db, { identity: null });
const server = createServer((req, res) => {
  if (
    req.method === "POST" &&
    req.url.split("?")[0].toLowerCase().replace(/\/$/, "") ===
      "/api/kick/webhook"
  ) {
    res.writeHead(404).end();
    return;
  }
  app(req, res);
});
server.listen(port, "127.0.0.1", () =>
  console.log(`Feed sintético · UI — http://127.0.0.1:${port}/`),
);
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, () => {
    clearInterval(timer);
    server.close(() => void db.close());
    server.closeAllConnections();
  });
}
