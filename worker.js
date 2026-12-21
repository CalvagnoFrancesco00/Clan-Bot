// Bot Telegram per il clan #YJR2VR2P (Clash of Clans) — da incollare in un Worker Cloudflare.
//
// Cosa fa:
//  • Avvisi automatici nel canale: guerra trovata, battaglia iniziata,
//    promemoria con chi deve ancora attaccare, risultato finale.
//  • Incursioni della Capitale: inizio del weekend, promemoria con gli attacchi
//    rimasti, risultato finale con i migliori saccheggiatori.
//  • Lega delle guerre tra clan (CWL): inizio di ogni giornata, promemoria
//    per chi non ha fatto l'attacco, risultato di ogni giornata.
//  • Comandi: /guerra /mancanti /cwl /capitale /classifica /donazioni /membri /clan
//             /pannello /piano /avversario /rush /anno /attacco /nuovi /collega /regole /aiuto
//   (funzionano anche i nomi inglesi /dashboard /scout /wrapped /rules)
//
// Secret da impostare nel Worker (Settings → Variables and Secrets):
//   COC_TOKEN     chiave di developer.clashofclans.com (IP nella chiave: 45.79.218.79)
//   TG_BOT_TOKEN  token del bot dato da @BotFather
//   TG_CHAT_ID    ID del canale o gruppo degli avvisi (il bot te lo dice con /start)
// Cron Trigger (Settings → Trigger Events): */5 * * * *
//
// FACOLTATIVO ma consigliato — storico per /pannello e /collega:
//   1. Cloudflare → Storage & Databases → KV → Create → nome "storico-clan"
//   2. Nel Worker: Settings → Bindings → Add → KV namespace
//      Variable name: STORICO   ·   KV namespace: storico-clan
//   Da quel momento il bot salva il risultato di ogni guerra e CWL e la
//   il pannello conta gli attacchi degli ultimi 30 giorni (senza KV usa solo l'ultima guerra).

// MINI APP (/app): l'app del clan dentro Telegram, già inclusa in questo file. Dopo aver incollato il codice:
//   1. apri l'indirizzo del Worker seguito da /setup (attiva il pulsante "App clan" nel menu del bot in privato)
//   2. per aprirla anche dal gruppo: BotFather → /mybots → il tuo bot → Bot Settings → Configure Mini App
//      → Enable Mini App → incolla l'indirizzo del Worker seguito da /app
//   I grafici di donazioni e trofei usano il KV STORICO: il bot salva un punto al giorno.
//
// REGOLE: il testo delle regole del clan sta nella sezione "Regole del clan" qui sotto.
//   Vale sia per il comando /regole sia per la scheda "Regole" dell'app.
//   Dopo averle cambiate apri di nuovo l'indirizzo del Worker seguito da /setup (per il menu dei comandi).

// ATTACCO CON IA (/attacco): il bot non vede il layout delle basi (l'API di Clash non lo dà). Prepara un testo con il tuo
//   villaggio, le truppe che i compagni possono donarti e il bersaglio: lo incolli in una chat con IA insieme allo
//   screenshot della base nemica. Usa il KV STORICO per ricordare i livelli di truppe del clan (4 membri ogni 5 minuti).
//   Si usa anche dall'app: scheda Guerra → pulsante "🤖 Attacco" sotto ogni base nemica.

// MOVIMENTI DEL CLAN (solo nell'app, nessun avviso nel gruppo): data di ingresso accanto a ogni membro e registro di chi
//   è entrato, uscito o rientrato, di sempre (scheda Clan → 📒 Movimenti). Il bot li ricava confrontando la lista dei membri ogni
//   5 minuti: funziona dal primo avvio in poi e richiede il KV STORICO.
// SCUDI DI GUERRA (/scudi e scheda "Scudi" dell'app): chi ha lo scudo verde o rosso, e chi non rispetta le regole
//   (es. "i Municipi 12 devono avere lo scudo verde") o ha lo scudo verde ma salta gli attacchi.
//   Le regole si cambiano dall'app: scheda Scudi → ⚙️ Imposta. Solo Capo e Co-capi, dopo aver confermato il profilo
//   una volta con il token API del gioco (Impostazioni → Altre impostazioni → Token API). Serve il KV STORICO.

// TACCUINO DEI CAPI (scheda "Taccuino" dell'app, visibile SOLO a Capo e Co-capi con il profilo verificato): richiami e meriti
//   sui membri, con due contatori separati. Superata una soglia di richiami (avviso, retrocessione, espulsione) il membro
//   finisce tra «Da decidere»; superata una soglia di merito (menzione, promozione) finisce tra «Da premiare».
//   Promozioni e menzioni si possono annunciare nel gruppo. Il bot propone da solo segnalazioni (attacchi saltati o a
//   3 stelle, Capitale, migliori donatori, scudi) che i capi confermano. Tutto si imposta dall'app: Taccuino → ⚙️.

const CLAN_TAG = "#YJR2VR2P";
const API = "https://cocproxy.royaleapi.dev/v1";

// Quante ore prima della fine della guerra mandare il promemoria
const PROMEMORIA_ORE = [12, 4, 1];

// CWL: quante ore prima della fine di ogni giornata mandare il promemoria
const PROMEMORIA_ORE_CWL = [4, 1];

// Incursioni della Capitale: quante ore prima della fine del weekend mandare il promemoria
const PROMEMORIA_ORE_CAPITALE = [24, 3];
const ATTACCHI_CAPITALE = 5; // attacchi base a testa (+1 bonus che si guadagna durante il weekend)

// Pannello: periodo considerato
const GIORNI_DASHBOARD = 30; // guerre e CWL degli ultimi N giorni (serve il KV STORICO)
const WEEKEND_DASHBOARD = 4; // ultimi N weekend di Incursioni finiti

const STEP = 5 * 60 * 1000; // deve combaciare col Cron (*/5 = ogni 5 minuti)
const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;

const RUOLI = { leader: "Capo", coLeader: "Co-capo", admin: "Anziano", member: "Membro" };

// ---------- Regole del clan ----------
// Modifica qui il testo: e = emoji, t = titolo, d = descrizione (\n per andare a capo).

const REGOLE_TITOLO = "Regole Clan Anto";
const REGOLE_MOTTO = "Rispetto, impegno e collaborazione = clan più forte!";
const REGOLE_CHIUSURA = "Insieme si vince!";
const REGOLE = [
  { e: "💬", t: "Attività in chat", d: "Essere attivi in chat: chi non lo è e non si fa vedere verrà considerato inattivo e sarà espulso." },
  { e: "🎁", t: "Donazioni e richieste", d: "Donare e chiedere truppe è fondamentale per il clan. Aiutatevi e siate sempre attivi nelle donazioni!" },
  { e: "📋", t: "Ordini del capo", d: "Eseguire gli ordini e gli schemi stabiliti dal capo per war/lega. La coordinazione è tutto!" },
  { e: "🛡️", t: "Rispetto degli scudi", d: "🔴 Scudo rosso = NO war\n🟢 Scudo verde = SÌ war\nControlla sempre il tuo scudo e rispetta le indicazioni!" },
  { e: "👑", t: "Eroi in miglioramento", d: "Chi ha gli eroi in miglioramento non farà war. In questo caso imposta lo scudo rosso." },
  { e: "🏰", t: "Capitale e donazioni", d: "Chi non fa Capitale e non dona verrà retrocesso; alla seconda volta espulso.\nChi è recluta e non fa Capitale verrà espulso." },
  { e: "📌", t: "Messaggi fissati", d: "Leggere sempre i messaggi fissati su CoC per rimanere aggiornati su tutto ciò che riguarda il clan." },
  { e: "⏱️", t: "Orario attacchi in war/lega", d: "1️⃣ Primo attacco entro 6 ore (o entro la sera, NON l'indomani).\n2️⃣ Secondo attacco di recupero: lo decide il capo." },
  { e: "🏯", t: "Castelli del clan", d: "I castelli del clan per war/lega vanno donati la sera prima dell'inizio della battaglia." },
  { e: "🆕", t: "Nuovi membri in war", d: "In war i nuovi membri verranno inseriti solo se dimostrano di essere attivi." },
  { e: "👥", t: "Limite profili", d: "Non più di 2 profili a testa." },
];

function testoRegole() {
  return [
    `📜 <b>${esc(REGOLE_TITOLO.toUpperCase())}</b>`,
    `<i>${esc(REGOLE_MOTTO)}</i>`,
    "",
    REGOLE.map((r, i) => `<b>${i + 1}. ${r.e} ${esc(r.t)}</b>\n${esc(r.d)}`).join("\n\n"),
    "",
    `👑 <b>${esc(REGOLE_CHIUSURA.toUpperCase())}</b> 👑`,
  ].join("\n");
}

// ---------- Novità del bot ----------
// Il messaggio che il comando /novita manda, con il pulsante per aprire l'app.
// Per mandarlo nel gruppo apri l'indirizzo del Worker seguito da /invia?cosa=novita&chat=<TG_CHAT_ID>
// Quando fai nuove modifiche cambia qui il testo: una riga per elemento.
// Si possono usare <b>grassetto</b> e <i>corsivo</i>; i simboli < e > da soli non vanno usati.
const NOVITA = [
  "🆕 <b>NOVITÀ NELL'APP DEL CLAN!</b>",
  "",
  "🎬 <b>Replay della guerra</b>: rivedi la guerra attacco dopo attacco sulla mappa, con le frecce, le stelle e il punteggio che sale. Play, pausa, velocità e barra del tempo",
  "🎯 <b>Probabilità di vittoria</b>: durante la guerra l'app simula migliaia di finali e ti dice quanto siamo messi bene, le stelle previste e quanto sale se attaccano tutti",
  "📈 <b>La curva della vittoria</b>: come è cambiata la probabilità a ogni attacco. Tocca la curva per saltare a quel momento",
  "📼 <b>Guerre passate</b>: da adesso ogni guerra finita resta nell'app per 70 giorni e si può rivedere",
  "",
  "👇 Apri la scheda ⚔️ Guerra dal pulsante qui sotto e premi «Replay della guerra»!",
];

async function cmdNovita(env, args, msg) {
  const testo = NOVITA.join("\n");
  // in privato il pulsante apre l'app direttamente; nel gruppo passa dal link del bot
  if (msg && msg.chat && msg.chat.type === "private" && ORIGIN) return { testo, bottoni: [[{ text: "📱 Apri l'app", web_app: { url: ORIGIN + "/app" } }]] };
  const bot = await nomeBot(env).catch(() => "");
  return bot ? { testo, bottoni: [[{ text: "📱 Apri l'app", url: `https://t.me/${bot}?startapp=clan` }]] } : testo;
}

async function cmdRegole() {
  return testoRegole();
}

// Livello massimo degli eroi per ogni Municipio, usato da /rush, /avversario e /anno.
// Se Supercell alza i limiti o aggiunge un Municipio, aggiorna qui.
// Gli eroi che non sono in tabella vengono mostrati ma non contano nel giudizio.
const CAP_EROI = {
  "Barbarian King": { 7: 5, 8: 20, 9: 30, 10: 40, 11: 50, 12: 65, 13: 75, 14: 85, 15: 90, 16: 95, 17: 100, 18: 110 },
  "Archer Queen": { 8: 10, 9: 30, 10: 40, 11: 50, 12: 65, 13: 75, 14: 85, 15: 90, 16: 95, 17: 100, 18: 110 },
  "Minion Prince": { 9: 10, 10: 20, 11: 30, 12: 40, 13: 50, 14: 60, 15: 70, 16: 80, 17: 90, 18: 95 },
  "Grand Warden": { 11: 20, 12: 40, 13: 50, 14: 60, 15: 65, 16: 70, 17: 75, 18: 85 },
  "Royal Champion": { 13: 25, 14: 30, 15: 40, 16: 45, 17: 50, 18: 55 },
  "Dragon Duke": { 18: 25 },
};
const NOMI_EROI = {
  "Barbarian King": "Re Barbaro",
  "Archer Queen": "Regina degli Arcieri",
  "Grand Warden": "Gran Sorvegliante",
  "Royal Champion": "Campionessa Reale",
  "Minion Prince": "Principe dei Minion",
  "Dragon Duke": "Duca Drago",
};
// Nomi italiani di truppe, incantesimi, macchine d'assedio e animali (quelli non in elenco restano in inglese)
const NOMI_IT = {
  Barbarian: "Barbaro", Archer: "Arciere", Giant: "Gigante", Goblin: "Goblin", "Wall Breaker": "Spaccamuro",
  Balloon: "Mongolfiera", Wizard: "Stregone", Healer: "Guaritrice", Dragon: "Drago", "P.E.K.K.A": "P.E.K.K.A",
  "Baby Dragon": "Drago Cucciolo", Miner: "Minatore", "Electro Dragon": "Elettrodrago", Yeti: "Yeti",
  "Dragon Rider": "Cavaliere del Drago", "Electro Titan": "Elettrotitano", "Root Rider": "Cavalcaradici",
  Thrower: "Lanciatore", Minion: "Sgherro", "Hog Rider": "Domatore di Cinghiali", Valkyrie: "Valchiria",
  Golem: "Golem", Witch: "Strega", "Lava Hound": "Mastino Lavico", Bowler: "Lanciamassi", "Ice Golem": "Golem di Ghiaccio",
  Headhunter: "Cacciatrice di Teste", "Apprentice Warden": "Apprendista Sorvegliante", Druid: "Druida", Furnace: "Fornace",
  "Wall Wrecker": "Sfondamura", "Battle Blimp": "Dirigibile da Battaglia", "Stone Slammer": "Lanciapietre",
  "Siege Barracks": "Caserma d'Assedio", "Log Launcher": "Lanciatronchi", "Flame Flinger": "Lanciafiamme",
  "Battle Drill": "Trivella da Battaglia", "Troop Launcher": "Lanciatruppe",
  "Lightning Spell": "Incantesimo Fulmine", "Healing Spell": "Incantesimo Guarigione", "Rage Spell": "Incantesimo Furia",
  "Jump Spell": "Incantesimo Salto", "Freeze Spell": "Incantesimo Congelamento", "Clone Spell": "Incantesimo Clonazione",
  "Invisibility Spell": "Incantesimo Invisibilità", "Recall Spell": "Incantesimo Richiamo", "Revive Spell": "Incantesimo Rianimazione",
  "Poison Spell": "Incantesimo Veleno", "Earthquake Spell": "Incantesimo Terremoto", "Haste Spell": "Incantesimo Velocità",
  "Skeleton Spell": "Incantesimo Scheletri", "Bat Spell": "Incantesimo Pipistrelli", "Overgrowth Spell": "Incantesimo Rigoglio",
  "Ice Block Spell": "Incantesimo Blocco di Ghiaccio",
  "Electro Owl": "Gufo Elettrico", "Mighty Yak": "Yak Possente", Unicorn: "Unicorno", "Poison Lizard": "Lucertola Velenosa",
  Phoenix: "Fenice", "Spirit Fox": "Volpe Spirituale", "Angry Jelly": "Medusa Furiosa",
};
const nomeIt = (n) => NOMI_IT[n] || n;

// Immagini che l'API di Clash mette a disposizione (stemmi dei clan, icone di leghe ed etichette)
const immagine = (u) => (u ? u.medium || u.large || u.small || u.tiny || "" : "");
// Lega dei trofei del giocatore (dall'aggiornamento del 2025 l'API può chiamarla leagueTier)
const legaDi = (p) => p.leagueTier || p.league || null;
// Nomi italiani delle etichette del clan (quelle non in elenco restano in inglese)
const NOMI_ETICHETTE = {
  "Clan Wars": "Guerre tra clan", "Clan War League": "Lega guerre tra clan", "Trophy Pushing": "Scalata trofei",
  "Friendly Wars": "Guerre amichevoli", "Clan Games": "Giochi del clan", "Builder Base": "Base del costruttore",
  "Base Designing": "Progettazione basi", International: "Internazionale", Farming: "Farming", Donations: "Donazioni",
  Friendly: "Amichevole", Talkative: "Chiacchieroni", Underdog: "Sfavoriti", Relaxed: "Rilassato", Competitive: "Competitivo",
  "Newbie Friendly": "Per principianti", "Clan Capital": "Capitale del clan",
};

// Super truppe: hanno lo stesso livello della truppa base, quindi non le contiamo
const SUPER_TRUPPE = new Set(["Sneaky Goblin", "Rocket Balloon", "Inferno Dragon", "Ice Hound"]);

// ---------- Clash of Clans ----------

async function coc(path, env) {
  const r = await fetch(API + "/clans/" + encodeURIComponent(CLAN_TAG) + path, {
    headers: { Authorization: "Bearer " + env.COC_TOKEN },
  });
  const data = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, data };
}

async function cocApi(path, env) {
  const r = await fetch(API + path, { headers: { Authorization: "Bearer " + env.COC_TOKEN } });
  const data = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, data };
}

const giocatore = (tag, env) => cocApi("/players/" + encodeURIComponent(tag), env);

// ---------- Lega delle guerre tra clan (CWL) ----------

// Cerca la nostra guerra tra quelle di una giornata e la gira in modo che "clan" sia il nostro
async function nostraGuerraCwl(warTags, env) {
  for (const tag of warTags) {
    if (!tag || tag === "#0") continue;
    const { ok, data: w } = await cocApi("/clanwarleagues/wars/" + encodeURIComponent(tag), env);
    if (!ok || !w.clan) continue;
    if (w.opponent.tag === CLAN_TAG) [w.clan, w.opponent] = [w.opponent, w.clan];
    if (w.clan.tag === CLAN_TAG) {
      w.attacksPerMember = 1;
      return w;
    }
  }
  return null;
}

// Restituisce { inWar, preparation, ended, giornate } oppure null se il clan non è in CWL
async function statoCwl(env) {
  const { ok, data: g } = await coc("/currentwar/leaguegroup", env);
  if (!ok || !g.rounds || !g.rounds.length || g.state === "notInWar") return null;
  const res = { inWar: null, preparation: null, ended: null, giornate: g.rounds.length };
  for (let i = g.rounds.length - 1; i >= 0; i--) {
    const tags = (g.rounds[i].warTags || []).filter((t) => t && t !== "#0");
    if (!tags.length) continue;
    const w = await nostraGuerraCwl(tags, env);
    if (!w) continue;
    w.giornata = i + 1;
    if (w.state === "preparation" && !res.preparation) res.preparation = w;
    else if (w.state === "inWar" && !res.inWar) res.inWar = w;
    else if (w.state === "warEnded") {
      res.ended = w;
      break;
    }
  }
  return res;
}

function testoCwl(c, now) {
  const parti = [];
  if (c.inWar) {
    const w = c.inWar;
    parti.push(`🎖️ <b>CWL – Giornata ${w.giornata}/${c.giornate}</b> contro <b>${esc(w.opponent.name)}</b>
${punteggio(w)}
⏳ Finisce tra ${tempoMancante(parseTime(w.endTime) - now)}

<b>Devono ancora attaccare:</b>
${elencoMancanti(w)}`);
  }
  if (c.preparation) {
    const w = c.preparation;
    const start = parseTime(w.startTime);
    parti.push(`🛡️ <b>Giornata ${w.giornata}/${c.giornate}</b> contro <b>${esc(w.opponent.name)}</b>: inizia tra ${tempoMancante(start - now)} (${ora(start)}).`);
  }
  if (!parti.length && c.ended) {
    const w = c.ended;
    parti.push(`🏁 <b>CWL – Giornata ${w.giornata}/${c.giornate} finita</b> contro <b>${esc(w.opponent.name)}</b>
${punteggio(w)}`);
  }
  return parti.join("\n\n");
}

function esito(w) {
  const s = w.clan.stars, so = w.opponent.stars, d = w.clan.destructionPercentage, dO = w.opponent.destructionPercentage;
  if (s === so && d === dO) return "pari";
  return s > so || (s === so && d > dO) ? "vinta" : "persa";
}

// ---------- Utilità ----------

// "20261020T151200.000Z" → millisecondi
function parseTime(s) {
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})/.exec(s || "");
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) : NaN;
}
const ora = (t) =>
  new Date(t).toLocaleString("it-IT", { timeZone: "Europe/Rome", weekday: "long", hour: "2-digit", minute: "2-digit" });
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const num = (n) => Number(n || 0).toLocaleString("it-IT");
const pct = (x) => x.toFixed(1).replace(".", ",");
const appenaSuccesso = (t, now) => t <= now && t > now - STEP;
const attacchi = (n) => `${n} ${n === 1 ? "attacco" : "attacchi"}`;
const perPosizione = (a, b) => a.mapPosition - b.mapPosition;
const medaglia = (i) => ["🥇", "🥈", "🥉"][i] || i + 1 + ".";

function tempoMancante(ms) {
  if (ms <= 0) return "pochi istanti";
  const h = Math.floor(ms / HOUR), m = Math.floor((ms % HOUR) / 60000);
  return h ? `${h} h ${m} min` : `${m} min`;
}

function chiManca(w) {
  const per = w.attacksPerMember || 2;
  return [...w.clan.members]
    .sort(perPosizione)
    .map((m) => ({ nome: m.name, pos: m.mapPosition, mancano: per - (m.attacks ? m.attacks.length : 0) }))
    .filter((m) => m.mancano > 0);
}

function elencoMancanti(w) {
  const l = chiManca(w);
  if (!l.length) return "Tutti hanno fatto i loro attacchi! 🎉";
  return l.map((m) => `${m.pos}. ${esc(m.nome)} — ${attacchi(m.mancano)}`).join("\n");
}

function punteggio(w) {
  return `⭐ ${w.clan.stars} – ${w.opponent.stars} ⭐\n💥 ${pct(w.clan.destructionPercentage)}% – ${pct(w.opponent.destructionPercentage)}%`;
}

const ERRORE_GUERRA =
  "Non riesco a leggere la guerra. Controlla che il registro guerre del clan sia <b>pubblico</b> e che COC_TOKEN sia giusto.";

// ID del canale salvato su Cloudflare, ripulito da spazi o virgolette messi per sbaglio
const idCanale = (env) => String(env.TG_CHAT_ID || "").replace(/[^0-9-]/g, "");

// ---------- Giocatori: eroi, laboratorio, ricerca per nome o tag ----------

const casa = (arr) => (arr || []).filter((x) => x.village === "home");
const eSuper = (nome) => nome.startsWith("Super ") || SUPER_TRUPPE.has(nome);

// Confronta i nomi senza guardare maiuscole, spazi e trattini, così "Minion Prince" e "minion_prince" coincidono
const normNome = (n) => String(n).toLowerCase().replace(/[^a-z]/g, "");

function capEroe(nome, th) {
  const chiave = Object.keys(CAP_EROI).find((k) => normNome(k) === normNome(nome));
  const t = chiave && CAP_EROI[chiave];
  if (!t) return null;
  const maxTh = Math.max(...Object.keys(t).map(Number));
  return th > maxTh ? t[maxTh] : t[th] || 0;
}

// Percentuale dei livelli eroe rispetto al massimo per il Municipio del giocatore
function percEroi(p) {
  let s = 0, c = 0;
  for (const h of casa(p.heroes)) {
    const cap = capEroe(h.name, p.townHallLevel);
    if (cap) {
      s += Math.min(h.level, cap);
      c += cap;
    }
  }
  return c ? (s / c) * 100 : null;
}

function percLivelli(lista) {
  let s = 0, c = 0;
  for (const x of lista) {
    s += x.level;
    c += x.maxLevel;
  }
  return c ? (s / c) * 100 : 0;
}

const unitaLab = (p) => [...casa(p.troops).filter((t) => !eSuper(t.name)), ...casa(p.spells)];

function normTag(s) {
  return "#" + s.trim().toUpperCase().replace(/^#/, "").replace(/O/g, "0");
}
// È un tag se inizia con # oppure se ha solo caratteri da tag e almeno una cifra
const sembraTag = (s) => /^#?[0289PYLQGRJCUVO]{3,12}$/i.test(s) && (s.startsWith("#") || /\d/.test(s));

// Trova un giocatore da tag, nome di un membro del clan o account collegato con /collega
async function trovaGiocatore(env, args, msg, comando) {
  let q = (args || "").trim();
  if (!q && env.STORICO && msg && msg.from) q = (await profiloVerificato(env, msg.from.id)) || "";
  if (!q)
    return {
      errore:
        `Scrivi il tag o il nome di un membro, per esempio <code>/${comando} #2PP</code> o <code>/${comando} Mario</code>.` +
        (env.STORICO ? "\nCollega il tuo profilo (in privato con <code>/collega #TUOTAG TOKEN</code> o dall'app, scheda Io) e non dovrai più scriverlo." : ""),
    };
  let tag;
  if (sembraTag(q)) tag = normTag(q);
  else {
    const { ok, data: c } = await coc("", env);
    if (!ok) return { errore: "Non riesco a leggere il clan. Controlla COC_TOKEN." };
    const ql = q.toLowerCase();
    const esatti = c.memberList.filter((m) => m.name.toLowerCase() === ql);
    const simili = esatti.length ? esatti : c.memberList.filter((m) => m.name.toLowerCase().includes(ql));
    if (!simili.length) return { errore: `Nessun membro del clan si chiama "${esc(q)}". Prova con il tag.` };
    if (simili.length > 1)
      return {
        errore: `Ho trovato più membri: ${simili.slice(0, 10).map((m) => `${esc(m.name)} (<code>${m.tag}</code>)`).join(", ")}.\nScrivi il nome completo o il tag.`,
      };
    tag = simili[0].tag;
  }
  const r = await giocatore(tag, env);
  if (!r.ok)
    return { errore: r.status === 404 ? `Giocatore <code>${esc(tag)}</code> non trovato.` : "Non riesco a leggere il giocatore. Riprova tra poco." };
  return { p: r.data };
}

// ---------- Storico guerre (KV, facoltativo) ----------

function recordGuerra(w, tipo) {
  const per = w.attacksPerMember || (tipo === "cwl" ? 1 : 2);
  const membri = {};
  for (const m of w.clan.members) {
    const att = m.attacks || [];
    membri[m.tag] = { n: m.name, f: att.length, d: per, s: att.reduce((s, a) => s + a.stars, 0) };
  }
  return { id: `${tipo}:${w.endTime}:${w.opponent.tag}`, tipo, fine: parseTime(w.endTime), avv: w.opponent.name, membri };
}

async function leggiStorico(env) {
  if (!env.STORICO) return null;
  try {
    return JSON.parse((await env.STORICO.get("storico")) || "[]");
  } catch (e) {
    return [];
  }
}

async function registraGuerra(env, w, tipo) {
  if (!env.STORICO || !w || w.state !== "warEnded") return;
  const s = await leggiStorico(env);
  const rec = recordGuerra(w, tipo);
  let x = s.find((y) => y.id === rec.id);
  if (x && x.r) return; // già salvata, replay compreso
  if (!x) {
    s.push(rec);
    x = rec;
  }
  // una volta sola per guerra: salva il replay (resta 70 giorni) e aggiorna il modello della previsione
  try {
    await env.STORICO.put("replay:" + rec.id, JSON.stringify(replayDa(w, tipo)), { expirationTtl: 70 * 86400 });
    await aggiornaModello(env, w);
    x.r = 1;
    x.e = esito(w);
    x.sc = [w.clan.stars, w.opponent.stars];
  } catch (e) {}
  const limite = Date.now() - 60 * DAY;
  await env.STORICO.put("storico", JSON.stringify(s.filter((y) => y.fine >= limite).slice(-100)));
}

// ---------- Replay della guerra ----------
// Tutti gli attacchi della guerra in ordine, con le basi dei due clan. L'API non dice l'ora di ogni attacco,
// solo l'ordine e la durata: il replay va quindi attacco per attacco.
// Ogni attacco è [ordine, lato (0 = attaccano i nostri, 1 = attaccano loro), posizione di chi attacca, posizione della base attaccata, stelle, distruzione %, durata in secondi]
function replayDa(w, tipo, extra = {}) {
  const pos = new Map();
  for (const m of [...w.clan.members, ...w.opponent.members]) pos.set(m.tag, m.mapPosition);
  const basi = (l) => [...l].sort(perPosizione).map((m) => ({ p: m.mapPosition, n: m.name, t: m.tag, th: m.townhallLevel }));
  const att = [];
  const metti = (l, lato) =>
    l.forEach((m) =>
      (m.attacks || []).forEach((a) =>
        att.push([a.order || 0, lato, pos.get(a.attackerTag) || m.mapPosition, pos.get(a.defenderTag) || 0, a.stars, Math.round(a.destructionPercentage), a.duration || 0])
      )
    );
  metti(w.clan.members, 0);
  metti(w.opponent.members, 1);
  att.sort((a, b) => a[0] - b[0]);
  return {
    id: `${tipo}:${w.endTime}:${w.opponent.tag}`,
    tipo,
    stato: w.state,
    size: w.teamSize,
    per: w.attacksPerMember || (tipo === "cwl" ? 1 : 2),
    inizio: parseTime(w.startTime),
    fine: parseTime(w.endTime),
    noi: { nome: w.clan.name, tag: w.clan.tag, stemma: immagine(w.clan.badgeUrls), stelle: w.clan.stars, distr: w.clan.destructionPercentage },
    loro: { nome: w.opponent.name, tag: w.opponent.tag, stemma: immagine(w.opponent.badgeUrls), stelle: w.opponent.stars, distr: w.opponent.destructionPercentage },
    basiNoi: basi(w.clan.members),
    basiLoro: basi(w.opponent.members),
    att,
    ...extra,
  };
}

// Modello della previsione (chiave KV "modello"): per ogni nostro membro, quante volte ha fatto 0, 1, 2 o 3 stelle
// secondo la differenza di Municipio con la base attaccata (da -2 a +2). "avv" raccoglie gli attacchi dei clan avversari.
async function aggiornaModello(env, w) {
  const mod = (await leggiJson(env, "modello", null)) || { m: {}, avv: {} };
  const thLoro = new Map(w.opponent.members.map((m) => [m.tag, m.townhallLevel]));
  const thNostri = new Map(w.clan.members.map((m) => [m.tag, m.townhallLevel]));
  const conta = (b, diff, stelle) => {
    const k = String(Math.max(-2, Math.min(2, diff)));
    (b[k] = b[k] || [0, 0, 0, 0])[stelle]++;
  };
  for (const m of w.clan.members)
    for (const a of m.attacks || []) {
      const th = thLoro.get(a.defenderTag);
      if (!th) continue;
      const x = (mod.m[m.tag] = mod.m[m.tag] || { n: m.name, b: {} });
      x.n = m.name;
      conta(x.b, m.townhallLevel - th, a.stars);
    }
  for (const m of w.opponent.members)
    for (const a of m.attacks || []) {
      const th = thNostri.get(a.defenderTag);
      if (th) conta(mod.avv, m.townhallLevel - th, a.stars);
    }
  await env.STORICO.put("modello", JSON.stringify(mod));
}

// Dati per la previsione: il modello più, per ogni membro, attacchi fatti / a disposizione e stelle negli ultimi 60 giorni
async function datiModello(env) {
  const [mod, storico] = await Promise.all([leggiJson(env, "modello", null), leggiStorico(env)]);
  const uso = {};
  for (const g of storico || [])
    for (const [tag, x] of Object.entries(g.membri || {})) {
      const u = (uso[tag] = uso[tag] || [0, 0, 0]);
      u[0] += x.f;
      u[1] += x.d;
      u[2] += x.s;
    }
  return { m: (mod && mod.m) || {}, avv: (mod && mod.avv) || {}, uso, haKv: !!env.STORICO };
}

// La guerra in corso così come arriva da Clash (guerra normale o giornata di CWL)
async function guerraGrezza(env) {
  const { ok, data: w } = await coc("/currentwar", env);
  if (ok && (w.state === "preparation" || w.state === "inWar")) return { w, tipo: "guerra", extra: {} };
  const c = await statoCwl(env);
  if (c && (c.inWar || c.preparation || c.ended)) {
    const x = c.inWar || c.preparation || c.ended;
    return { w: x, tipo: "cwl", extra: { giornata: x.giornata, giornate: c.giornate } };
  }
  if (ok && w.state === "warEnded") return { w, tipo: "guerra", extra: {} };
  return null;
}

// ---------- Telegram ----------

async function tg(env, method, body) {
  const r = await fetch(`https://api.telegram.org/bot${env.TG_BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return r.json().catch(() => ({ ok: false }));
}

// Telegram accetta al massimo 4096 caratteri: i messaggi lunghi vengono spezzati sulle righe
function spezza(testo, max = 3800) {
  if (testo.length <= max) return [testo];
  const parti = [];
  let cur = "";
  for (const riga of testo.split("\n")) {
    if (cur && (cur + "\n" + riga).length > max) {
      parti.push(cur);
      cur = riga;
    } else cur = cur ? cur + "\n" + riga : riga;
  }
  if (cur) parti.push(cur);
  return parti;
}

async function invia(env, chatId, text) {
  let r = { ok: false };
  for (const parte of spezza(text)) {
    r = await tg(env, "sendMessage", { chat_id: chatId, text: parte, parse_mode: "HTML", disable_web_page_preview: true });
    if (!r.ok) break;
  }
  return r;
}

async function tgFoto(env, chatId, png, didascalia) {
  const f = new FormData();
  f.append("chat_id", String(chatId));
  f.append("caption", didascalia);
  f.append("parse_mode", "HTML");
  f.append("photo", new Blob([png], { type: "image/png" }), "anno.png");
  const r = await fetch(`https://api.telegram.org/bot${env.TG_BOT_TOKEN}/sendPhoto`, { method: "POST", body: f });
  return r.json().catch(() => ({ ok: false }));
}

// Una risposta è testo semplice oppure una foto con il testo di ripiego (se Telegram rifiuta l'immagine)
async function rispondi(env, chatId, r) {
  if (typeof r === "string") return invia(env, chatId, r);
  if (r.bottoni) return tg(env, "sendMessage", { chat_id: chatId, text: r.testo, parse_mode: "HTML", reply_markup: { inline_keyboard: r.bottoni } });
  const out = await tgFoto(env, chatId, r.foto, r.didascalia);
  return out.ok ? out : invia(env, chatId, r.testo);
}

async function segreto(env) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("webhook:" + env.TG_BOT_TOKEN));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 48);
}

// ---------- Comandi di base ----------

async function cmdGuerra(env) {
  const { ok, data: w } = await coc("/currentwar", env);
  if (!ok || (w.state !== "preparation" && w.state !== "inWar")) {
    // nessuna guerra normale in corso: guarda se c'è la CWL
    const c = await statoCwl(env);
    if (c && (c.inWar || c.preparation)) return testoCwl(c, Date.now());
  }
  if (!ok) return ERRORE_GUERRA;
  if (!w.state || w.state === "notInWar") return "🕊️ Il clan non è in guerra in questo momento.";
  const opp = esc(w.opponent.name);
  const now = Date.now();
  if (w.state === "preparation") {
    const start = parseTime(w.startTime);
    return `🛡️ <b>Preparazione</b> contro <b>${opp}</b> (${w.teamSize} contro ${w.teamSize})\nLa battaglia inizia tra ${tempoMancante(start - now)} (${ora(start)}).`;
  }
  if (w.state === "inWar") {
    const end = parseTime(w.endTime);
    return `⚔️ <b>Battaglia</b> contro <b>${opp}</b>\n${punteggio(w)}\n⏳ Finisce tra ${tempoMancante(end - now)}\n\n<b>Devono ancora attaccare:</b>\n${elencoMancanti(w)}`;
  }
  return `🏁 <b>Guerra finita</b> contro <b>${opp}</b>\n${punteggio(w)}`;
}

async function cmdMancanti(env) {
  const { ok, data: w } = await coc("/currentwar", env);
  if (ok && w.state === "inWar") return `<b>Devono ancora attaccare:</b>\n${elencoMancanti(w)}`;
  const c = await statoCwl(env);
  if (c && c.inWar)
    return `🎖️ <b>CWL – Giornata ${c.inWar.giornata}/${c.giornate}</b>\n<b>Devono ancora attaccare:</b>\n${elencoMancanti(c.inWar)}`;
  if (!ok) return ERRORE_GUERRA;
  return "Non c'è una battaglia in corso adesso.";
}

async function cmdDonazioni(env) {
  const { ok, data: c } = await coc("", env);
  if (!ok) return "Non riesco a leggere il clan. Controlla COC_TOKEN.";
  const l = [...c.memberList].sort((a, b) => b.donations - a.donations);
  const righe = l.map((m, i) => `${medaglia(i)} ${esc(m.name)} — ${num(m.donations)} <i>(ricevute ${num(m.donationsReceived)})</i>`);
  return `🎁 <b>Donazioni della stagione</b>\n\n${righe.join("\n")}`;
}

async function cmdMembri(env) {
  const { ok, data: c } = await coc("", env);
  if (!ok) return "Non riesco a leggere il clan. Controlla COC_TOKEN.";
  const l = [...c.memberList].sort((a, b) => b.trophies - a.trophies);
  const righe = l.map(
    (m, i) => `${i + 1}. ${esc(m.name)} — 🏆 ${num(m.trophies)} · Mun ${m.townHallLevel ?? "?"}${m.role !== "member" ? " · " + (RUOLI[m.role] || m.role) : ""}`
  );
  return `👥 <b>Membri (${l.length}/50)</b>\n\n${righe.join("\n")}`;
}

// /nuovi — i membri che non sono ancora Anziani (ruolo "Membro"): da quando sono nel clan e quanto sono attivi.
// Utile per decidere le promozioni. Con un numero (/nuovi 30) mostra solo chi è entrato negli ultimi N giorni.
async function cmdNuovi(env, args) {
  const giorni = Number(String(args || "").trim()) || 0;
  const [rc, rr, mov, storico] = await Promise.all([
    coc("", env),
    coc("/capitalraidseasons?limit=1", env),
    leggiJson(env, "movimenti", null),
    leggiStorico(env),
  ]);
  if (!rc.ok) return "Non riesco a leggere il clan. Controlla COC_TOKEN.";
  const reg = (mov && mov.membri) || {};
  const ora = Date.now();
  const raid = rr.ok && rr.data.items && rr.data.items[0] ? rr.data.items[0] : null;
  const capMem = new Map(((raid && raid.members) || []).map((m) => [m.tag, m]));

  let lista = rc.data.memberList
    .filter((m) => m.role === "member")
    .map((m) => {
      const x = reg[m.tag];
      const dal = x ? x.dal : null;
      // attacchi di guerra/CWL fatti da quando è entrato (serve lo storico guerre nel KV)
      let gf = 0, gd = 0;
      for (const g of storico || []) {
        const y = g.membri[m.tag];
        if (y && (!dal || g.fine >= dal)) {
          gf += y.f;
          gd += y.d;
        }
      }
      const cm = capMem.get(m.tag);
      return { m, dal, stima: x ? !!x.stima : true, volte: x ? x.volte || 1 : 1, gf, gd, cm };
    });
  const tot = lista.length;
  if (giorni) lista = lista.filter((x) => x.dal && !x.stima && x.dal >= ora - giorni * DAY);
  // prima i più recenti; chi c'era già prima del registro va in fondo
  lista.sort((a, b) => (a.stima - b.stima) || (b.dal || 0) - (a.dal || 0) || a.m.name.localeCompare(b.m.name));

  const quando = (x) => {
    if (!x.dal) return "data di ingresso non nota";
    const g = Math.floor((ora - x.dal) / DAY);
    const d = new Date(x.dal).toLocaleDateString("it-IT", { day: "numeric", month: "short", timeZone: "Europe/Rome" });
    if (x.stima) return `nel clan almeno dal ${d}`;
    return `entrato il ${d} · ${g < 1 ? "oggi" : g === 1 ? "da 1 giorno" : `da ${g} giorni`}`;
  };
  const righe = lista.map((x, i) => {
    const cap = raid ? (x.cm ? `${x.cm.attacks}/${x.cm.attackLimit + (x.cm.bonusAttackLimit || 0)}` : `0/${ATTACCHI_CAPITALE}`) : "–";
    return [
      `${i + 1}. <b>${esc(x.m.name)}</b> — M${x.m.townHallLevel ?? "?"} · 🏆 ${num(x.m.trophies)}`,
      `     📅 ${quando(x)}${x.volte > 1 ? ` · 🔁 rientrato ${x.volte - 1 === 1 ? "1 volta" : x.volte - 1 + " volte"}` : ""}`,
      `     🎁 ${num(x.m.donations)} donate · ⚔️ ${x.gd ? `${x.gf}/${x.gd}` : "–"} guerra · 🏰 ${cap} Capitale`,
    ].join("\n");
  });

  const titolo = giorni
    ? `🆕 <b>Membri entrati negli ultimi ${giorni} giorni</b> (non ancora Anziani): ${lista.length}`
    : `🆕 <b>Membri non ancora Anziani</b>: ${tot} su ${rc.data.memberList.length}`;
  if (!lista.length) return `${titolo}\n\n${giorni ? "Nessuno in questo periodo." : "Sono tutti Anziani o più. 👑"}`;
  return [
    titolo,
    "",
    righe.join("\n\n"),
    "",
    `<i>⚔️ attacchi di guerra/CWL fatti da quando è entrato · 🏰 attacchi dell'ultimo weekend della Capitale · 🎁 donazioni della stagione.${mov ? "" : " Le date di ingresso arrivano dal registro dei movimenti (serve il KV STORICO)."} Scrivi /nuovi 30 per vedere solo chi è entrato negli ultimi 30 giorni.</i>`,
  ].join("\n");
}

async function cmdClan(env) {
  const { ok, data: c } = await coc("", env);
  if (!ok) return "Non riesco a leggere il clan. Controlla COC_TOKEN.";
  const capo = c.memberList.find((m) => m.role === "leader");
  return [
    `🏰 <b>${esc(c.name)}</b> (${esc(c.tag)})`,
    `Livello ${c.clanLevel} · ${c.members}/50 membri`,
    `🏆 ${num(c.clanPoints)} trofei clan`,
    `⚔️ ${num(c.warWins)} guerre vinte${c.warWinStreak ? ` · serie di ${c.warWinStreak}` : ""}`,
    c.warLeague ? `🎖️ Lega CWL: ${esc(c.warLeague.name)}` : "",
    capo ? `👑 Capo: ${esc(capo.name)}` : "",
    c.description ? `\n<i>${esc(c.description)}</i>` : "",
  ].filter(Boolean).join("\n");
}

async function cmdCwl(env) {
  const { ok, data: g } = await coc("/currentwar/leaguegroup", env);
  if (!ok || !g.rounds || !g.rounds.length || g.state === "notInWar")
    return "🎖️ Il clan non è nella Lega delle guerre tra clan in questo momento.";
  const now = Date.now();
  const nomi = new Map((g.clans || []).map((c) => [c.tag, c.name]));
  const classifica = new Map([...nomi.keys()].map((t) => [t, { stelle: 0, distr: 0 }]));
  const righe = [];
  let vinte = 0, perse = 0, pari = 0;

  for (let i = 0; i < g.rounds.length; i++) {
    const n = `${i + 1}.`;
    const tags = (g.rounds[i].warTags || []).filter((t) => t && t !== "#0");
    if (!tags.length) {
      righe.push(`${n} ⏳ avversario non ancora sorteggiato`);
      continue;
    }
    // tutte le guerre della giornata, per la classifica del girone
    const guerre = await Promise.all(
      tags.map((t) => cocApi("/clanwarleagues/wars/" + encodeURIComponent(t), env).then((r) => (r.ok ? r.data : null)))
    );
    let nostra = null;
    for (const w of guerre) {
      if (!w || !w.clan || w.state === "preparation") {
        if (w && w.clan && (w.clan.tag === CLAN_TAG || w.opponent.tag === CLAN_TAG)) nostra = w;
        continue;
      }
      const finita = w.state === "warEnded";
      for (const [a, b] of [[w.clan, w.opponent], [w.opponent, w.clan]]) {
        if (nomi.size && !nomi.has(a.tag)) continue;
        const c = classifica.get(a.tag) || { stelle: 0, distr: 0 };
        const vince = a.stars > b.stars || (a.stars === b.stars && a.destructionPercentage > b.destructionPercentage);
        c.stelle += a.stars + (finita && vince ? 10 : 0);
        c.distr += a.destructionPercentage;
        classifica.set(a.tag, c);
      }
      if (w.clan.tag === CLAN_TAG || w.opponent.tag === CLAN_TAG) nostra = w;
    }
    if (!nostra) {
      righe.push(`${n} ❔ guerra non trovata`);
      continue;
    }
    if (nostra.opponent.tag === CLAN_TAG) [nostra.clan, nostra.opponent] = [nostra.opponent, nostra.clan];
    nostra.attacksPerMember = 1;
    const opp = esc(nostra.opponent.name);
    const st = `⭐ ${nostra.clan.stars}–${nostra.opponent.stars}`;
    if (nostra.state === "warEnded") {
      const r = esito(nostra);
      if (r === "vinta") vinte++;
      else if (r === "persa") perse++;
      else pari++;
      righe.push(`${n} ${r === "vinta" ? "🏆" : r === "persa" ? "❌" : "🤝"} ${opp} — ${st}`);
    } else if (nostra.state === "inWar") {
      const manca = chiManca(nostra).length;
      righe.push(
        `${n} ⚔️ <b>${opp} — ${st}</b>\n     in corso, finisce tra ${tempoMancante(parseTime(nostra.endTime) - now)} · ${manca ? `${manca === 1 ? "manca" : "mancano"} ${attacchi(manca)}` : "tutti hanno attaccato"}`
      );
    } else {
      righe.push(`${n} 🛡️ ${opp} — preparazione, inizia ${ora(parseTime(nostra.startTime))}`);
    }
  }

  const ordine = [...classifica].sort((a, b) => b[1].stelle - a[1].stelle || b[1].distr - a[1].distr);
  const pos = ordine.findIndex(([t]) => t === CLAN_TAG) + 1;
  const top = ordine
    .map(([t, c], i) => `${i + 1}. ${t === CLAN_TAG ? "<b>" : ""}${esc(nomi.get(t) || t)} — ⭐ ${c.stelle}${t === CLAN_TAG ? "</b>" : ""}`)
    .join("\n");

  return [
    `🎖️ <b>Lega delle guerre tra clan</b>${g.season ? ` · ${esc(g.season)}` : ""}`,
    "",
    righe.join("\n"),
    "",
    `Bilancio: ${vinte} vinte · ${perse} perse${pari ? ` · ${pari} pari` : ""}`,
    pos ? `\n<b>Classifica del girone</b> (siete ${pos}° su ${ordine.length})\n${top}` : "",
    "<i>Stelle in classifica: stelle fatte + 10 per ogni giornata vinta.</i>",
  ].join("\n");
}

// ---------- Incursioni della Capitale ----------

async function statoCapitale(env) {
  const r = await coc("/capitalraidseasons?limit=1", env);
  if (!r.ok || !r.data.items || !r.data.items.length) return { ok: r.ok, raid: null };
  return { ok: true, raid: r.data.items[0] };
}

// Chi ha ancora attacchi: chi ha già attaccato ma non ha finito + i membri che non hanno mai attaccato
async function attacchiRimastiCapitale(env, raid) {
  const giocatori = new Map((raid.members || []).map((m) => [m.tag, m]));
  const { ok, data: c } = await coc("", env);
  const membri = ok ? c.memberList : [];
  const lista = [];
  for (const m of membri) {
    const g = giocatori.get(m.tag);
    const fatti = g ? g.attacks : 0;
    const limite = g ? g.attackLimit + (g.bonusAttackLimit || 0) : ATTACCHI_CAPITALE;
    if (fatti < limite) lista.push({ nome: m.name, fatti, limite });
  }
  return lista.sort((a, b) => a.fatti - b.fatti || a.nome.localeCompare(b.nome));
}

function elencoCapitale(lista) {
  if (!lista.length) return "Tutti hanno usato i loro attacchi! 🎉";
  const zero = lista.filter((x) => x.fatti === 0);
  const parziali = lista.filter((x) => x.fatti > 0);
  const parti = [];
  if (zero.length) parti.push(`<b>Non hanno ancora attaccato (${zero.length}):</b>\n${zero.map((x) => esc(x.nome)).join(", ")}`);
  if (parziali.length)
    parti.push(`<b>Hanno ancora attacchi:</b>\n${parziali.map((x) => `• ${esc(x.nome)} — ${x.fatti}/${x.limite}`).join("\n")}`);
  return parti.join("\n\n");
}

function riassuntoCapitale(raid) {
  const top = [...(raid.members || [])]
    .sort((a, b) => b.capitalResourcesLooted - a.capitalResourcesLooted)
    .slice(0, 5)
    .map((m, i) => `${medaglia(i)} ${esc(m.name)} — ${num(m.capitalResourcesLooted)}`);
  return [
    `💰 Oro della capitale saccheggiato: <b>${num(raid.capitalTotalLoot)}</b>`,
    `🏘️ Capitali conquistate: ${num(raid.raidsCompleted)} · distretti distrutti: ${num(raid.enemyDistrictsDestroyed)}`,
    `⚔️ Attacchi usati: ${num(raid.totalAttacks)} · partecipanti: ${(raid.members || []).length}`,
    top.length ? `\n<b>Migliori saccheggiatori</b>\n${top.join("\n")}` : "",
  ].filter(Boolean).join("\n");
}

async function cmdCapitale(env) {
  const { ok, raid } = await statoCapitale(env);
  if (!ok) return "Non riesco a leggere le Incursioni della Capitale. Riprova tra poco.";
  if (!raid) return "🏰 Nessun weekend di Incursioni trovato.";
  const now = Date.now();
  const end = parseTime(raid.endTime);
  if (raid.state === "ongoing") {
    const lista = await attacchiRimastiCapitale(env, raid);
    return `🏰 <b>Incursioni della Capitale in corso</b>\n⏳ Finiscono tra ${tempoMancante(end - now)} (${ora(end)})\n\n${riassuntoCapitale(raid)}\n\n${elencoCapitale(lista)}`;
  }
  // weekend finito: il prossimo inizia una settimana dopo l'ultimo
  const prossimo = parseTime(raid.startTime) + 7 * DAY;
  return `🏰 <b>Ultime Incursioni della Capitale</b> (finite ${ora(end)})\n\n${riassuntoCapitale(raid)}\n\nIl prossimo weekend inizia ${prossimo > now ? ora(prossimo) : "a breve"}.`;
}

async function cmdClassificaCapitale(env) {
  const { ok, raid } = await statoCapitale(env);
  if (!ok) return "Non riesco a leggere le Incursioni della Capitale. Riprova tra poco.";
  if (!raid) return "🏰 Nessun weekend di Incursioni trovato.";
  const giocatori = [...(raid.members || [])].sort(
    (a, b) => b.capitalResourcesLooted - a.capitalResourcesLooted || a.attacks - b.attacks
  );
  const righe = giocatori.map((m, i) => {
    const media = m.attacks ? Math.round(m.capitalResourcesLooted / m.attacks) : 0;
    const limite = m.attackLimit + (m.bonusAttackLimit || 0);
    return `${medaglia(i)} ${esc(m.name)} — ${num(m.capitalResourcesLooted)}\n     ⚔️ ${m.attacks}/${limite} attacchi · media ${num(media)}`;
  });
  // membri del clan che non hanno fatto nemmeno un attacco
  const { ok: okClan, data: c } = await coc("", env);
  const fatti = new Set(giocatori.map((m) => m.tag));
  const assenti = okClan ? c.memberList.filter((m) => !fatti.has(m.tag)).map((m) => esc(m.name)) : [];
  const stato =
    raid.state === "ongoing"
      ? `in corso, finisce tra ${tempoMancante(parseTime(raid.endTime) - Date.now())}`
      : `finito ${ora(parseTime(raid.endTime))}`;
  return [
    `🏆 <b>Classifica Incursioni della Capitale</b>`,
    `<i>Weekend ${stato}</i>`,
    `💰 Totale: <b>${num(raid.capitalTotalLoot)}</b> · ${giocatori.length} partecipanti`,
    "",
    righe.length ? righe.join("\n") : "Nessuno ha ancora attaccato.",
    assenti.length ? `\n😴 <b>Nessun attacco (${assenti.length}):</b> ${assenti.join(", ")}` : "",
  ].join("\n");
}

// ---------- /pannello — chi carica il clan ----------

// Punteggio di ogni membro (guerre + Capitale + donazioni), usato da /pannello e dalla Mini App
function calcolaRighe(membri, raids, guerre) {
  // le donazioni contano rispetto ai migliori donatori (80° percentile), non al solo primo
  const don = membri.map((m) => m.donations).sort((a, b) => b - a);
  const rifDon = Math.max(1, don[Math.floor(don.length * 0.2)] || 1);

  return membri
    .map((m) => {
      let gf = 0, gd = 0, gs = 0;
      for (const g of guerre) {
        const x = g.membri[m.tag];
        if (x) {
          gf += x.f;
          gd += x.d;
          gs += x.s;
        }
      }
      let cf = 0, cd = 0;
      for (const r of raids) {
        const x = (r.members || []).find((y) => y.tag === m.tag);
        cf += x ? x.attacks : 0;
        cd += x ? x.attackLimit + (x.bonusAttackLimit || 0) : ATTACCHI_CAPITALE;
      }
      const parti = [];
      if (gd) parti.push([0.4, gf / gd]);
      if (cd) parti.push([0.35, cf / cd]);
      parti.push([0.25, Math.min(1, m.donations / rifDon)]);
      const peso = parti.reduce((s, [p]) => s + p, 0);
      const score = Math.round((parti.reduce((s, [p, v]) => s + p * v, 0) / peso) * 100);
      return { m, gf, gd, gs, cf, cd, score };
    })
    .sort((a, b) => b.score - a.score);
}

async function cmdDashboard(env) {
  const [rc, rr] = await Promise.all([coc("", env), coc(`/capitalraidseasons?limit=${WEEKEND_DASHBOARD + 1}`, env)]);
  if (!rc.ok) return "Non riesco a leggere il clan. Controlla COC_TOKEN.";
  const membri = rc.data.memberList;
  // solo weekend finiti: quello in corso sarebbe ingiusto per chi deve ancora attaccare
  const raids = rr.ok ? (rr.data.items || []).filter((r) => r.state !== "ongoing").slice(0, WEEKEND_DASHBOARD) : [];

  const storico = await leggiStorico(env);
  let guerre;
  if (storico) {
    const limite = Date.now() - GIORNI_DASHBOARD * DAY;
    guerre = storico.filter((g) => g.fine >= limite);
  } else {
    const { ok, data: w } = await coc("/currentwar", env);
    guerre = ok && (w.state === "inWar" || w.state === "warEnded") ? [recordGuerra(w, "guerra")] : [];
  }

  const righe = calcolaRighe(membri, raids, guerre);

  const dett = (x) =>
    `⚔️ ${x.gd ? `${x.gf}/${x.gd}` : "–"} · 🏰 ${x.cd ? `${x.cf}/${x.cd}` : "–"} · 🎁 ${num(x.m.donations)}`;

  const mvp = righe.slice(0, 5).map((x, i) => `${medaglia(i)} <b>${esc(x.m.name)}</b> — ${x.score}/100\n     ${dett(x)}${x.gs ? ` · ⭐ ${x.gs}` : ""}`);

  const promuovere = righe.filter((x) => x.m.role === "member" && x.score >= 70).slice(0, 6);

  const rischio = righe
    .filter((x) => x.score < 35)
    .map((x) => {
      const motivi = [];
      if (x.gd && x.gf < x.gd) motivi.push(`${attacchi(x.gd - x.gf)} di guerra saltati`);
      if (x.cd && x.cf === 0) motivi.push("nessun attacco nella Capitale");
      if (!x.m.donations) motivi.push("0 donazioni");
      return motivi.length ? `• ${esc(x.m.name)} (${x.score}) — ${motivi.join(", ")}` : null;
    })
    .filter(Boolean)
    .reverse();

  const tabella = righe.map((x, i) => `${i + 1}. ${esc(x.m.name)} — <b>${x.score}</b> · ${dett(x)}`);

  return [
    `📊 <b>Pannello del clan</b>`,
    "",
    `<b>🏅 MVP</b>`,
    mvp.join("\n"),
    "",
    `<b>⬆️ Da promuovere ad Anziano</b>`,
    promuovere.length ? promuovere.map((x) => `• ${esc(x.m.name)} (${x.score})`).join("\n") : "Nessun membro sopra 70 punti.",
    "",
    `<b>⚠️ A rischio</b>`,
    rischio.length ? rischio.join("\n") : "Nessuno, ottimo lavoro! 💪",
    "",
    `<b>📋 Classifica completa</b>`,
    tabella.join("\n"),
    "",
    `<i>Punteggio: 40% attacchi in guerra/CWL, 35% attacchi nella Capitale, 25% donazioni.</i>`,
    `<i>⚔️ ${guerre.length} guerre ${storico ? `negli ultimi ${GIORNI_DASHBOARD} giorni` : "(senza KV STORICO conto solo l'ultima)"} · 🏰 ultimi ${raids.length} weekend · 🎁 stagione corrente. Chi è entrato da poco può risultare penalizzato nella Capitale.</i>`,
  ].join("\n");
}

// ---------- /piano — pianificatore CWL ----------

// Assegna i bersagli: i più forti scelgono per primi la base più alta che possono fare da 3 stelle
function assegnaBersagli(attaccanti, nemici) {
  const liberi = [...nemici];
  const piano = [];
  const ordine = [...attaccanti].sort((a, b) => b.townhallLevel - a.townhallLevel || a.mapPosition - b.mapPosition);
  for (const a of ordine) {
    if (!liberi.length) break;
    let scelta = liberi
      .filter((e) => e.townhallLevel <= a.townhallLevel)
      .sort((x, y) => y.townhallLevel - x.townhallLevel || x.mapPosition - y.mapPosition)[0];
    if (!scelta) scelta = [...liberi].sort((x, y) => x.townhallLevel - y.townhallLevel || y.mapPosition - x.mapPosition)[0];
    liberi.splice(liberi.indexOf(scelta), 1);
    piano.push({ a, e: scelta });
  }
  return piano.sort((x, y) => x.a.mapPosition - y.a.mapPosition);
}

function righePiano(piano) {
  return piano.map(({ a, e }) => {
    const diff = a.townhallLevel - e.townhallLevel;
    const icona = diff > 0 ? "👍" : diff === 0 ? "⚔️" : "⚠️";
    return `${icona} ${a.mapPosition}. ${esc(a.name)} (M${a.townhallLevel}) → ${e.mapPosition}. ${esc(e.name)} (M${e.townhallLevel})`;
  });
}

async function cmdPiano(env) {
  const { ok, data: g } = await coc("/currentwar/leaguegroup", env);
  if (!ok || !g.rounds || !g.rounds.length || g.state === "notInWar")
    return "🎖️ Il clan non è nella CWL in questo momento: il pianificatore funziona durante la Lega.";

  const noi = (g.clans || []).find((c) => c.tag === CLAN_TAG);
  const roster = noi ? noi.members : [];

  const guerre = [];
  for (let i = 0; i < g.rounds.length; i++) {
    const tags = (g.rounds[i].warTags || []).filter((t) => t && t !== "#0");
    if (!tags.length) continue;
    const w = await nostraGuerraCwl(tags, env);
    if (w) {
      w.giornata = i + 1;
      guerre.push(w);
    }
  }

  // Rendimento di ogni membro nelle giornate già giocate
  const stats = new Map();
  for (const w of guerre) {
    if (w.state === "preparation") continue;
    const finita = w.state === "warEnded";
    for (const m of w.clan.members) {
      const s = stats.get(m.tag) || { nome: m.name, giocate: 0, fatti: 0, mancati: 0, stelle: 0, distr: 0 };
      const att = m.attacks || [];
      if (finita || att.length) s.giocate++;
      if (finita && !att.length) s.mancati++;
      s.fatti += att.length;
      for (const a of att) {
        s.stelle += a.stars;
        s.distr += a.destructionPercentage;
      }
      stats.set(m.tag, s);
    }
  }

  const prep = guerre.find((w) => w.state === "preparation");
  const live = guerre.find((w) => w.state === "inWar");
  const teamSize = (prep || live || guerre[0] || {}).teamSize || 15;

  // Valutazione: Municipio prima di tutto, poi stelle medie, forte penalità per chi salta l'attacco
  const valuta = (m) => {
    const s = stats.get(m.tag);
    let v = (m.townHallLevel || 0) * 10;
    if (s && s.fatti) v += (s.stelle / s.fatti) * 4;
    if (s) v -= s.mancati * 30;
    return v;
  };
  const classifica = [...roster].sort((a, b) => valuta(b) - valuta(a));
  const consigliati = classifica.slice(0, teamSize);

  const parti = [`🧠 <b>Pianificatore CWL</b>${g.season ? ` · ${esc(g.season)}` : ""}`];

  // Bersagli per la battaglia di oggi (solo chi non ha attaccato, basi non ancora da 3 stelle)
  if (live) {
    const attaccanti = live.clan.members.filter((m) => !(m.attacks || []).length);
    const nemici = live.opponent.members.filter((e) => ((e.bestOpponentAttack || {}).stars || 0) < 3);
    const piano = assegnaBersagli(attaccanti, nemici);
    parti.push(
      `\n⚔️ <b>Oggi – Giornata ${live.giornata}</b> contro <b>${esc(live.opponent.name)}</b>, finisce tra ${tempoMancante(parseTime(live.endTime) - Date.now())}`,
      piano.length ? righePiano(piano).join("\n") : attaccanti.length ? "Tutte le basi sono già da 3 stelle! 🎉" : "Tutti hanno già attaccato! 🎉"
    );
  }

  // Formazione e bersagli per la giornata in preparazione
  if (prep) {
    const attuali = new Set(prep.clan.members.map((m) => m.tag));
    const dentro = consigliati.filter((m) => !attuali.has(m.tag));
    const fuori = prep.clan.members.filter((m) => !consigliati.some((c) => c.tag === m.tag));
    parti.push(
      `\n🛡️ <b>Domani – Giornata ${prep.giornata}</b> contro <b>${esc(prep.opponent.name)}</b> (${prep.teamSize} contro ${prep.teamSize}), inizia ${ora(parseTime(prep.startTime))}`,
      dentro.length || fuori.length
        ? `<b>Cambi consigliati in formazione:</b>\n${dentro.map((m) => `➕ ${esc(m.name)} (M${m.townHallLevel})`).join("\n")}${dentro.length && fuori.length ? "\n" : ""}${fuori.map((m) => `➖ ${esc(m.name)} (M${m.townhallLevel})`).join("\n")}`
        : "✅ La formazione attuale è già quella consigliata.",
      `\n<b>Bersagli consigliati:</b>`,
      righePiano(assegnaBersagli(prep.clan.members, prep.opponent.members)).join("\n")
    );
  } else if (!live) {
    parti.push(`\n<b>Formazione consigliata (${teamSize}):</b>\n${consigliati.map((m, i) => `${i + 1}. ${esc(m.name)} (M${m.townHallLevel})`).join("\n")}`);
  }

  const giocato = [...stats.values()].filter((s) => s.giocate).sort((a, b) => b.stelle - a.stelle || b.distr - a.distr);
  if (giocato.length)
    parti.push(
      `\n📈 <b>Rendimento finora</b>`,
      giocato
        .map(
          (s, i) =>
            `${medaglia(i)} ${esc(s.nome)} — ⭐ ${s.stelle} in ${attacchi(s.fatti)}${s.fatti ? ` · 💥 ${Math.round(s.distr / s.fatti)}%` : ""}${s.mancati ? ` · ❌ ${s.mancati} saltati` : ""}`
        )
        .join("\n")
    );

  const panchina = [...stats.values()].filter((s) => s.mancati);
  if (panchina.length) parti.push(`\n🪑 <b>Da far riposare</b> (hanno saltato l'attacco): ${panchina.map((s) => esc(s.nome)).join(", ")}`);

  parti.push(`\n<i>👍 Municipio più alto del bersaglio · ⚔️ stesso Municipio · ⚠️ bersaglio più forte. I suggerimenti si basano su Municipio e rendimento: usateli come base, non come legge.</i>`);
  return parti.join("\n");
}

// ---------- /avversario — analisi dell'avversario ----------

async function guerraAttiva(env) {
  const { ok, data: w } = await coc("/currentwar", env);
  if (ok && (w.state === "preparation" || w.state === "inWar")) return { w, titolo: "guerra", cwl: false };
  const c = await statoCwl(env);
  if (c && (c.inWar || c.preparation)) {
    const x = c.inWar || c.preparation;
    return { w: x, titolo: `CWL – Giornata ${x.giornata}/${c.giornate}`, cwl: true };
  }
  return { errore: ok || c ? "🕊️ Nessuna guerra o giornata di CWL in corso: l'analisi serve quando c'è un avversario." : ERRORE_GUERRA };
}

function distribuzioneTh(membri) {
  const conta = {};
  for (const m of membri) conta[m.townhallLevel] = (conta[m.townhallLevel] || 0) + 1;
  return Object.keys(conta)
    .map(Number)
    .sort((a, b) => b - a)
    .map((th) => `M${th}×${conta[th]}`)
    .join(" · ");
}

async function cmdScout(env) {
  const a = await guerraAttiva(env);
  if (a.errore) return a.errore;
  const w = a.w;
  const nemici = [...w.opponent.members].sort(perPosizione);
  const nostri = [...w.clan.members].sort(perPosizione);
  // Cloudflare (piano gratuito) permette circa 50 richieste per comando
  const budget = a.cwl ? 15 : 40;

  const [dettagli, rClan] = await Promise.all([
    Promise.all(nemici.slice(0, budget).map((m) => giocatore(m.tag, env).then((r) => (r.ok ? r.data : null)).catch(() => null))),
    cocApi("/clans/" + encodeURIComponent(w.opponent.tag), env),
  ]);

  const info = nemici.map((m, i) => {
    const p = dettagli[i] || null;
    const eroi = p ? percEroi(p) : null;
    const specchio = nostri[i];
    const diff = specchio ? specchio.townhallLevel - m.townhallLevel : 0;
    const tre = ((m.bestOpponentAttack || {}).stars || 0) === 3;
    const facilita = diff * 20 + (eroi != null ? (100 - eroi) * 0.6 : 0) + (nemici.length - i) * 0.1;
    return { m, p, eroi, diff, tre, facilita, specchio };
  });

  const parti = [`🔍 <b>Analisi avversario: ${esc(w.opponent.name)}</b> (${a.titolo})`];
  if (rClan.ok) {
    const c = rClan.data;
    parti.push(
      `Livello ${c.clanLevel} · ${num(c.warWins)} guerre vinte${c.isWarLogPublic && c.warLosses != null ? ` · ${num(c.warLosses)} perse · ${num(c.warTies)} pari` : ""}${c.warWinStreak ? ` · serie di ${c.warWinStreak}` : ""}${c.warLeague ? ` · ${esc(c.warLeague.name)}` : ""}`
    );
  }
  parti.push(`\n<b>Municipi</b>\nNoi: ${distribuzioneTh(nostri)}\nLoro: ${distribuzioneTh(nemici)}`);

  const facili = info.filter((x) => !x.tre).sort((x, y) => y.facilita - x.facilita).slice(0, 5);
  if (facili.length) {
    parti.push(
      `\n🎯 <b>Bersagli più facili</b>`,
      facili
        .map((x) => {
          const motivi = [];
          if (x.diff > 0) motivi.push(`Municipio più basso del suo specchio (M${x.specchio.townhallLevel})`);
          if (x.eroi != null && x.eroi < 85) motivi.push(`eroi al ${Math.round(x.eroi)}%`);
          if (!motivi.length) motivi.push("tra i più deboli rimasti");
          return `• ${x.m.mapPosition}. ${esc(x.m.name)} (M${x.m.townhallLevel}) — ${motivi.join(", ")}`;
        })
        .join("\n")
    );
  } else parti.push("\n🎉 Tutte le basi sono già state fatte da 3 stelle!");

  parti.push(
    `\n📋 <b>Tutte le basi</b>`,
    info
      .map((x) => {
        const eroi = x.eroi != null ? ` · eroi ${Math.round(x.eroi)}%` : "";
        const stelle = x.p ? ` · ⭐ ${num(x.p.warStars)}` : "";
        return `${x.m.mapPosition}. ${esc(x.m.name)} — M${x.m.townhallLevel}${eroi}${stelle}${x.tre ? " ✅" : ""}`;
      })
      .join("\n")
  );

  parti.push(
    `\n<i>Eroi % = livello degli eroi rispetto al massimo del loro Municipio. ⭐ = stelle di guerra in carriera. ✅ = già fatta da 3 stelle.${nemici.length > budget ? ` Dettagli solo per i primi ${budget} (limite di richieste di Cloudflare).` : ""}</i>`
  );
  return parti.join("\n");
}

// ---------- /rush — controllo rush ----------

function analisiRush(p) {
  const th = p.townHallLevel;
  const eroi = casa(p.heroes).map((h) => {
    const cap = capEroe(h.name, th);
    return { nome: NOMI_EROI[h.name] || h.name, raw: h.name, livello: h.level, cap, capPrec: cap == null ? null : capEroe(h.name, th - 1) };
  });
  let mancaPrec = 0, totPrec = 0, mancaOra = 0;
  for (const e of eroi) {
    if (e.cap == null) continue;
    mancaPrec += Math.max(0, e.capPrec - e.livello);
    totPrec += e.capPrec;
    mancaOra += Math.max(0, e.cap - e.livello);
  }
  const lab = unitaLab(p);
  const priorita = lab
    .filter((u) => u.level < u.maxLevel)
    .sort((a, b) => a.level / a.maxLevel - b.level / b.maxLevel)
    .slice(0, 5);

  let verdetto;
  const r = totPrec ? mancaPrec / totPrec : 0;
  if (!totPrec && !mancaOra) verdetto = "✅ Niente da segnalare per gli eroi a questo Municipio";
  else if (r === 0) verdetto = mancaOra ? "✅ Non rushato" : "💎 Eroi al massimo per il tuo Municipio";
  else if (r < 0.1) verdetto = "🟡 Leggermente rushato";
  else if (r < 0.25) verdetto = "🟠 Rushato";
  else verdetto = "🔴 Molto rushato";

  return { eroi, mancaPrec, mancaOra, lab: percLivelli(lab), equip: percLivelli(casa(p.heroEquipment)), priorita, verdetto };
}

async function cmdRush(env, args, msg) {
  const g = await trovaGiocatore(env, args, msg, "rush");
  if (g.errore) return g.errore;
  const p = g.p;
  const a = analisiRush(p);
  const righeEroi = a.eroi.map((e) => {
    if (!e.cap) return `▫️ ${e.nome} — livello ${e.livello} <i>(limite non in tabella, nome API: ${esc(e.raw)})</i>`;
    const icona = e.livello >= e.cap ? "✅" : e.livello < e.capPrec ? "🔴" : "🟡";
    const nota = e.livello < e.capPrec ? ` <i>(sotto il massimo del Mun ${p.townHallLevel - 1}: ${e.capPrec})</i>` : "";
    return `${icona} ${e.nome} — ${e.livello}/${e.cap}${nota}`;
  });
  return [
    `🧪 <b>Controllo rush: ${esc(p.name)}</b> (${esc(p.tag)})`,
    `Municipio ${p.townHallLevel}${p.townHallWeaponLevel ? ` (arma ${p.townHallWeaponLevel})` : ""}`,
    "",
    `<b>${a.verdetto}</b>`,
    "",
    `<b>Eroi</b>`,
    righeEroi.length ? righeEroi.join("\n") : "Nessun eroe sbloccato.",
    a.mancaPrec ? `\n🔴 Mancano <b>${a.mancaPrec}</b> livelli eroe solo per arrivare al Municipio precedente.` : null,
    a.mancaOra ? `🟡 Mancano ${a.mancaOra} livelli eroe per maxare questo Municipio.` : null,
    "",
    `🔬 Laboratorio e animali: ${Math.round(a.lab)}% del massimo assoluto`,
    a.equip ? `🛠️ Equipaggiamento eroi: ${Math.round(a.equip)}% del massimo assoluto` : null,
    a.priorita.length ? `\n<b>Più indietro (da guardare in laboratorio):</b>\n${a.priorita.map((u) => `• ${esc(nomeIt(u.name))} — ${u.level}/${u.maxLevel}`).join("\n")}` : null,
    "",
    `<i>Rushato = eroi sotto il massimo del Municipio precedente. Il laboratorio è confrontato con il massimo del gioco, quindi ai Municipi bassi è normale che sia basso.</i>`,
  ].filter((x) => x != null).join("\n").replace(/\n{3,}/g, "\n\n");
}

// ---------- /anno — il tuo Clash in una card (immagine PNG) ----------

// Indirizzo pubblico del Worker: serve al convertitore per scaricare il disegno della card.
// Si aggiorna da solo a ogni richiesta che arriva al Worker.
let ORIGIN = "";

const CARRIERA = [
  ["Gold Grab", "💰", "Oro rubato"],
  ["Elixir Escapade", "💧", "Elisir rubato"],
  ["Heroic Heist", "⚫", "Elisir nero rubato"],
  ["Conqueror", "⚔️", "Attacchi vinti"],
  ["Unbreakable", "🛡️", "Difese vinte"],
  ["Friend in Need", "🎁", "Truppe donate"],
  ["Sharing is caring", "✨", "Incantesimi donati"],
  ["Wall Buster", "🧱", "Mura distrutte"],
  ["Humiliator", "🏛️", "Municipi distrutti"],
  ["War League Legend", "🎖️", "Stelle in CWL"],
  ["Aggressive Capitalism", "🏰", "Oro Capitale saccheggiato"],
  ["Most Valuable Clanmate", "🤝", "Oro Capitale donato"],
];

const senzaEmoji = (s) => String(s).replace(/[\p{Extended_Pictographic}️‍]/gu, "").trim();
const xml = (s) => esc(s).replace(/[\u0000-\u001f]/g, "");
const compatto = (n) => {
  n = Number(n || 0);
  if (n >= 1e9) return (n / 1e9).toFixed(1).replace(".", ",") + " Mld";
  if (n >= 1e6) return (n / 1e6).toFixed(1).replace(".", ",") + " Mln";
  return num(n);
};

// Tutti i dati della card in un posto solo, usati sia dall'immagine sia dal testo di ripiego
function datiAnno(p) {
  const ach = (n) => {
    const a = (p.achievements || []).find((x) => x.name === n);
    return a ? a.value : null;
  };
  const truppe = casa(p.troops).filter((t) => !eSuper(t.name));
  const completamento = percLivelli([...casa(p.heroes), ...truppe, ...casa(p.spells), ...casa(p.heroEquipment)]);
  const truppaTop = [...truppe].sort((a, b) => b.level / b.maxLevel - a.level / a.maxLevel || b.level - a.level)[0];
  const eroeTop = [...casa(p.heroes)].sort((a, b) => b.level - a.level)[0];
  const achCasa = (p.achievements || []).filter((a) => a.village === "home");

  const profili = [
    ["⚔️ Il Guerriero", (p.warStars || 0) / 2000, "Vivi per le guerre: le stelle parlano per te."],
    ["🌾 Il Farmer", (ach("Conqueror") || 0) / 12000, "Attacchi senza sosta: i depositi nemici tremano."],
    ["🎁 Il Benefattore", (ach("Friend in Need") || 0) / 150000, "Il clan va avanti anche grazie alle tue truppe."],
    ["🏰 L'Architetto della Capitale", (ach("Most Valuable Clanmate") || 0) / 3000000, "La Capitale ha il tuo nome sui mattoni."],
  ].sort((a, b) => b[1] - a[1]);
  let [titolo, , frase] = profili[0];
  if (completamento >= 97) [titolo, frase] = ["💎 Il Maxato", "Non c'è più niente da potenziare… quasi."];
  else if (profili[0][1] === 0) [titolo, frase] = ["🌱 Il Nuovo Arrivato", "Il bello deve ancora venire."];

  return {
    nome: p.name,
    tag: p.tag,
    th: p.townHallLevel,
    livello: p.expLevel,
    clan: p.clan ? p.clan.name : "",
    titolo,
    frase,
    trofei: p.trophies,
    record: p.bestTrophies,
    lega: (legaDi(p) || {}).name || "",
    warStars: p.warStars,
    attackWins: p.attackWins,
    defenseWins: p.defenseWins,
    donations: p.donations,
    received: p.donationsReceived,
    completamento,
    eroi: casa(p.heroes).map((h) => ({
      nome: NOMI_EROI[h.name] || h.name,
      livello: h.level,
      cap: capEroe(h.name, p.townHallLevel) || null,
    })),
    eroeTop: eroeTop ? `${NOMI_EROI[eroeTop.name] || eroeTop.name} (livello ${eroeTop.level})` : null,
    truppaTop: truppaTop ? `${nomeIt(truppaTop.name)} (${truppaTop.level}/${truppaTop.maxLevel})` : null,
    stelleAch: achCasa.reduce((s, a) => s + a.stars, 0),
    totAch: achCasa.length * 3,
    carriera: CARRIERA.map(([n, emoji, etichetta]) => ({ emoji, etichetta, valore: ach(n) })).filter((x) => x.valore),
  };
}

function testoAnno(d) {
  return [
    `🎬 <b>IL TUO ANNO SU CLASH</b>`,
    `<b>${esc(d.nome)}</b> · ${esc(d.tag)}`,
    `<i>Municipio ${d.th} · livello ${d.livello}${d.clan ? ` · ${esc(d.clan)}` : ""}</i>`,
    "",
    `Quest'anno sei…`,
    `<b>${d.titolo}</b>`,
    `<i>${d.frase}</i>`,
    "",
    `━━━━━━━━━━━━━━`,
    `🏆 Trofei: <b>${num(d.trofei)}</b> · record <b>${num(d.record)}</b>${d.lega ? ` · ${esc(d.lega)}` : ""}`,
    `⭐ Stelle di guerra: <b>${num(d.warStars)}</b>`,
    `🗡️ Questa stagione: ${num(d.attackWins)} attacchi vinti · ${num(d.defenseWins)} difese vinte`,
    `🎁 Questa stagione: ${num(d.donations)} donate · ${num(d.received)} ricevute`,
    "",
    `<b>📜 In carriera</b>`,
    d.carriera.map((x) => `${x.emoji} ${x.etichetta}: <b>${num(x.valore)}</b>`).join("\n"),
    "",
    `<b>💪 Il tuo villaggio</b>`,
    `📈 Completamento: <b>${Math.round(d.completamento)}%</b> del massimo del gioco`,
    d.eroeTop ? `👑 Eroe più forte: ${esc(d.eroeTop)}` : null,
    d.truppaTop ? `❤️ Truppa più curata: ${esc(d.truppaTop)}` : null,
    d.totAch ? `🏅 Obiettivi: ${d.stelleAch}/${d.totAch} stelle` : null,
    `━━━━━━━━━━━━━━`,
    `<i>Condividilo nel clan! Prova anche /rush per vedere cosa potenziare.</i>`,
  ].filter((x) => x != null).join("\n");
}

// Disegno della card: formato verticale 1080×1920, adatto alle storie
function svgAnno(d) {
  const W = 1080, H = 1920;
  const nome = d.nome.length > 18 ? d.nome.slice(0, 17) + "…" : d.nome;
  const fsNome = nome.length <= 11 ? 92 : nome.length <= 14 ? 76 : 60;
  const titolo = senzaEmoji(d.titolo);
  const fsTitolo = titolo.length > 22 ? 46 : 58;
  const perc = Math.max(0, Math.min(100, d.completamento));
  const R = 112, circ = 2 * Math.PI * R;

  const tile3 = [
    ["TROFEI", compatto(d.trofei)],
    ["RECORD", compatto(d.record)],
    ["STELLE DI GUERRA", compatto(d.warStars)],
  ]
    .map(([et, v], i) => {
      const x = 60 + i * 330;
      return `<rect x="${x}" y="650" width="300" height="140" rx="28" fill="#ffffff" fill-opacity="0.07" stroke="#ffffff" stroke-opacity="0.12"/>
  <text x="${x + 150}" y="700" text-anchor="middle" font-size="21" letter-spacing="2" fill="#a9b4e8">${et}</text>
  <text x="${x + 150}" y="763" text-anchor="middle" font-size="${String(v).length > 8 ? 40 : 52}" font-weight="800" fill="#ffffff">${xml(v)}</text>`;
    })
    .join("\n  ");

  const eroi = d.eroi
    .slice(0, 6)
    .map((h, i) => {
      const y = 886 + i * (d.eroi.length > 5 ? 58 : 68);
      if (!h.cap)
        return `<text x="440" y="${y}" font-size="27" font-weight="700" fill="#ffffff">${xml(h.nome)}</text>
  <text x="990" y="${y}" text-anchor="end" font-size="27" font-weight="800" fill="#ffd36e">${h.livello}</text>`;
      const frac = Math.max(0, Math.min(1, h.livello / h.cap));
      const pieno = h.livello >= h.cap;
      return `<text x="440" y="${y}" font-size="27" font-weight="700" fill="#ffffff">${xml(h.nome)}</text>
  <text x="990" y="${y}" text-anchor="end" font-size="27" font-weight="800" fill="${pieno ? "#5fe3a1" : "#ffd36e"}">${h.livello}/${h.cap}</text>
  <rect x="440" y="${y + 14}" width="550" height="16" rx="8" fill="#ffffff" fill-opacity="0.12"/>
  <rect x="440" y="${y + 14}" width="${Math.max(16, Math.round(550 * frac))}" height="16" rx="8" fill="${pieno ? "#5fe3a1" : "url(#oro)"}"/>`;
    })
    .join("\n  ");

  const carriera = d.carriera
    .slice(0, 6)
    .map((x, i) => {
      const cx = 60 + (i % 2) * 495, cy = 1330 + Math.floor(i / 2) * 154;
      const v = compatto(x.valore);
      return `<rect x="${cx}" y="${cy}" width="465" height="130" rx="28" fill="#ffffff" fill-opacity="0.07" stroke="#ffffff" stroke-opacity="0.12"/>
  <text x="${cx + 30}" y="${cy + 48}" font-size="24" fill="#a9b4e8">${xml(x.etichetta)}</text>
  <text x="${cx + 30}" y="${cy + 105}" font-size="${v.length > 9 ? 42 : 52}" font-weight="800" fill="#ffffff">${xml(v)}</text>`;
    })
    .join("\n  ");

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="'DejaVu Sans','Liberation Sans',Arial,Helvetica,sans-serif">
  <defs>
    <linearGradient id="sfondo" x1="0" y1="0" x2="0.4" y2="1">
      <stop offset="0" stop-color="#0a0f2c"/><stop offset="0.55" stop-color="#1b1146"/><stop offset="1" stop-color="#34165e"/>
    </linearGradient>
    <linearGradient id="oro" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#ffe08a"/><stop offset="1" stop-color="#f5a623"/>
    </linearGradient>
    <radialGradient id="alone1" cx="0.5" cy="0.5" r="0.5"><stop offset="0" stop-color="#7a5cff" stop-opacity="0.55"/><stop offset="1" stop-color="#7a5cff" stop-opacity="0"/></radialGradient>
    <radialGradient id="alone2" cx="0.5" cy="0.5" r="0.5"><stop offset="0" stop-color="#f5a623" stop-opacity="0.35"/><stop offset="1" stop-color="#f5a623" stop-opacity="0"/></radialGradient>
  </defs>
  <rect width="${W}" height="${H}" fill="url(#sfondo)"/>
  <circle cx="980" cy="120" r="520" fill="url(#alone1)"/>
  <circle cx="60" cy="1700" r="560" fill="url(#alone2)"/>

  <text x="60" y="120" font-size="28" font-weight="800" letter-spacing="8" fill="url(#oro)">IL TUO ANNO SU CLASH</text>
  <text x="60" y="${fsNome > 80 ? 235 : 225}" font-size="${fsNome}" font-weight="800" fill="#ffffff">${xml(nome)}</text>
  <text x="60" y="292" font-size="32" fill="#a9b4e8">${xml(d.tag)}</text>
  <text x="60" y="345" font-size="34" fill="#ffffff" fill-opacity="0.92">Livello ${d.livello}${d.lega ? " · " + xml(d.lega) : ""}</text>

  <circle cx="926" cy="250" r="78" fill="#ffffff" fill-opacity="0.06" stroke="url(#oro)" stroke-width="7"/>
  <text x="926" y="232" text-anchor="middle" font-size="22" letter-spacing="2" fill="#a9b4e8">MUN.</text>
  <text x="926" y="290" text-anchor="middle" font-size="64" font-weight="800" fill="url(#oro)">${d.th}</text>

  <rect x="60" y="430" width="960" height="180" rx="40" fill="#ffffff" fill-opacity="0.08" stroke="url(#oro)" stroke-width="3"/>
  <text x="540" y="484" text-anchor="middle" font-size="23" letter-spacing="5" fill="#a9b4e8">QUEST'ANNO SEI…</text>
  <text x="540" y="548" text-anchor="middle" font-size="${fsTitolo}" font-weight="800" fill="url(#oro)">${xml(titolo)}</text>
  <text x="540" y="591" text-anchor="middle" font-size="25" fill="#ffffff" fill-opacity="0.85">${xml(d.frase)}</text>

  ${tile3}

  <rect x="60" y="830" width="960" height="392" rx="36" fill="#ffffff" fill-opacity="0.07" stroke="#ffffff" stroke-opacity="0.12"/>
  <g transform="translate(240 1026)">
    <circle r="${R}" fill="none" stroke="#ffffff" stroke-opacity="0.12" stroke-width="26"/>
    <circle r="${R}" fill="none" stroke="url(#oro)" stroke-width="26" stroke-linecap="round" stroke-dasharray="${((perc / 100) * circ).toFixed(1)} ${circ.toFixed(1)}" transform="rotate(-90)"/>
    <text y="14" text-anchor="middle" font-size="64" font-weight="800" fill="#ffffff">${Math.round(perc)}%</text>
    <text y="54" text-anchor="middle" font-size="21" fill="#a9b4e8">completato</text>
  </g>
  ${eroi}

  <text x="60" y="1296" font-size="26" font-weight="800" letter-spacing="6" fill="url(#oro)">IN CARRIERA</text>
  ${carriera}

  <text x="540" y="1852" text-anchor="middle" font-size="30" font-weight="700" fill="#ffffff" fill-opacity="0.9">${xml(d.clan || "Clash of Clans")}</text>
  <text x="540" y="1892" text-anchor="middle" font-size="21" letter-spacing="3" fill="#a9b4e8">CREATO DAL BOT DEL CLAN</text>
</svg>`;
}

// Firma che protegge l'indirizzo /card.svg: solo il bot può chiedere un disegno
async function firmaCard(env, tag) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`card:${tag}:${env.TG_BOT_TOKEN}`));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 20);
}

// Trasforma il disegno in PNG con il servizio gratuito wsrv.nl. Se qualcosa va storto restituisce null.
async function immagineAnno(env, tag) {
  if (!ORIGIN) return null;
  const svgUrl = `${ORIGIN}/card.svg?tag=${encodeURIComponent(tag)}&sig=${await firmaCard(env, tag)}&t=${Date.now()}`;
  try {
    const r = await fetch(`https://wsrv.nl/?output=png&url=${encodeURIComponent(svgUrl)}`, { signal: AbortSignal.timeout(20000) });
    if (!r.ok || !(r.headers.get("content-type") || "").includes("image/png")) return null;
    return await r.arrayBuffer();
  } catch (e) {
    return null;
  }
}

async function cmdWrapped(env, args, msg) {
  const g = await trovaGiocatore(env, args, msg, "anno");
  if (g.errore) return g.errore;
  const d = datiAnno(g.p);
  const testo = testoAnno(d);
  const png = await immagineAnno(env, g.p.tag);
  if (!png) return testo;
  return { foto: png, didascalia: `🎬 <b>${esc(d.nome)}</b> · ${esc(senzaEmoji(d.titolo))}`, testo };
}

// ---------- /collega — associa il tuo account Telegram al tuo tag ----------

async function cmdCollega(env, args, msg) {
  if (!env.STORICO) return "Per collegare il tuo account serve lo spazio KV <b>STORICO</b> (istruzioni in cima al codice del bot).";
  if (!msg || !msg.from) return "Scrivi /collega in privato al bot: nei canali non posso sapere chi sei.";
  const privato = msg.chat && msg.chat.type === "private";
  const parti = (args || "").trim().split(/\s+/).filter(Boolean);
  // il token non deve restare visibile: provo sempre a cancellare il messaggio che lo contiene
  if (parti.length >= 2) await tg(env, "deleteMessage", { chat_id: msg.chat.id, message_id: msg.message_id }).catch(() => {});
  if (!privato)
    return `🔐 Per sicurezza il profilo si collega <b>in privato</b> con il bot (il token non va scritto nel gruppo).\nApri la chat con me e scrivi <code>/collega #TUOTAG TOKEN</code>, oppure usa l'app (scheda Io).`;
  if (parti.length < 2)
    return [
      "🔐 Per collegare il tuo profilo serve il <b>token API</b> del gioco, così nessuno può spacciarsi per te.",
      "",
      "1. Clash of Clans → ⚙️ Impostazioni → Altre impostazioni → <b>Token API</b> → Mostra",
      "2. Copialo e scrivimi subito: <code>/collega #TUOTAG TOKEN</code> (o il tuo nome al posto del tag)",
      "",
      "<i>Il token dura pochi minuti: se scade, mostralo di nuovo. Cancello il messaggio appena lo leggo.</i>",
    ].join("\n");
  const token = parti.pop();
  const g = await trovaGiocatore(env, parti.join(" "), null, "collega");
  if (g.errore) return g.errore;
  const v = await verificaTokenTag(env, g.p.tag, token);
  if (v.errore) return "⚠️ " + esc(v.errore);
  await collegaVerificato(env, msg.from.id, g.p.tag);
  return `✅ Collegato e verificato: <b>${esc(g.p.name)}</b> (${esc(g.p.tag)}).\nOra puoi usare /anno, /rush e /attacco senza scrivere il tag, e l'app ti riconosce.`;
}

// ---------- Avvisi automatici della Capitale ----------

async function controllaCapitale(env, now) {
  const { raid } = await statoCapitale(env);
  if (!raid) return;
  const chat = idCanale(env);
  const start = parseTime(raid.startTime), end = parseTime(raid.endTime);

  if (raid.state === "ongoing" && appenaSuccesso(start, now))
    return invia(env, chat, `🏰 <b>Le Incursioni della Capitale sono iniziate!</b>\nAvete ${ATTACCHI_CAPITALE} attacchi a testa (+1 bonus) fino a ${ora(end)}.\nNon lasciate attacchi inutilizzati! ⚒️`);

  if (raid.state === "ongoing") {
    for (const h of PROMEMORIA_ORE_CAPITALE) {
      if (appenaSuccesso(end - h * HOUR, now)) {
        const quando = h === 1 ? "Manca 1 ora" : `Mancano ${h} ore`;
        const lista = await attacchiRimastiCapitale(env, raid);
        return invia(env, chat, `⏰ <b>${quando} alla fine delle Incursioni della Capitale!</b>\n💰 Saccheggiato finora: ${num(raid.capitalTotalLoot)}\n\n${elencoCapitale(lista)}`);
      }
    }
  }

  // risultato: mezz'ora dopo la fine, così il gioco ha già chiuso i conti del weekend
  if (raid.state === "ended" && appenaSuccesso(end + 30 * 60 * 1000, now))
    return invia(env, chat, `🏁 <b>Incursioni della Capitale finite!</b>\n\n${riassuntoCapitale(raid)}\n\nGrazie a tutti! 🏰`);
}

// ---------- Elenco comandi ----------

const AIUTO = [
  "🤖 <b>Comandi del bot del clan</b>",
  "/regole — le regole del clan",
  "/attacco [numero] — prepara il testo per farti consigliare all'IA come attaccare una base",
  "/guerra — stato della guerra (anche CWL) e punteggio",
  "/mancanti — chi deve ancora attaccare",
  "/scudi — scudi di guerra: chi è verde, chi è rosso e chi non rispetta le regole",
  "/cwl — riepilogo della Lega: giornate, risultati e classifica",
  "/piano — pianificatore CWL: formazione e bersagli consigliati",
  "/avversario — analisi del clan avversario e bersagli facili",
  "/capitale — Incursioni della Capitale: bottino e attacchi rimasti",
  "/classifica — classifica completa degli attacchi della Capitale",
  "/pannello — chi carica il clan: MVP, promozioni e membri a rischio",
  "/donazioni — classifica donazioni",
  "/membri — membri con trofei e Municipio",
  "/nuovi [giorni] — i membri non ancora Anziani: da quando sono nel clan e quanto sono attivi",
  "/clan — informazioni sul clan",
  "/novita — le ultime novità del bot e dell'app",
  "/rush #TAG — quanto è rushato un villaggio (anche col nome)",
  "/anno #TAG — il tuo anno su Clash in una card immagine da condividere",
  "/collega #TAG TOKEN — (in privato) collega il tuo profilo con il token API del gioco",
  "/app — l'app del clan dentro Telegram: classifica, guerra, grafici, regole e profili",
  "",
  "Gli avvisi di guerra arrivano da soli in questo canale.",
].join("\n");

const COMANDI = {
  regole: cmdRegole,
  attacco: cmdAttacco,
  rules: cmdRegole,
  guerra: cmdGuerra,
  mancanti: cmdMancanti,
  scudi: cmdScudi,
  scudo: cmdScudi,
  cwl: cmdCwl,
  piano: cmdPiano,
  pianificatore: cmdPiano,
  avversario: cmdScout,
  scout: cmdScout,
  capitale: cmdCapitale,
  classifica: cmdClassificaCapitale,
  pannello: cmdDashboard,
  dashboard: cmdDashboard,
  donazioni: cmdDonazioni,
  membri: cmdMembri,
  nuovi: cmdNuovi,
  clan: cmdClan,
  rush: cmdRush,
  anno: cmdWrapped,
  wrapped: cmdWrapped,
  collega: cmdCollega,
  app: cmdApp,
  novita: cmdNovita,
  novità: cmdNovita,
  aiuto: async () => AIUTO,
  help: async () => AIUTO,
};

async function gestisciMessaggio(env, msg) {
  const testo = (msg.text || "").trim();
  if (!testo.startsWith("/")) return;
  const comando = testo.slice(1).split(/[\s@]/)[0].toLowerCase();
  const args = testo.replace(/^\/\S+\s*/, "");
  const chatId = msg.chat.id;
  const privato = msg.chat.type === "private";

  if (comando === "start") {
    if (privato) return invia(env, chatId, "👋 Ciao! Sono il bot del clan.\n\n" + AIUTO);
    const collegato = String(chatId) === idCanale(env);
    const testoStart = collegato
      ? "✅ Questa chat è collegata: qui arriveranno gli avvisi di guerra.\n\n" + AIUTO
      : `👋 Ciao! L'ID di questa chat è:\n<code>${chatId}</code>\n\nSalvalo nel Worker come Secret <b>TG_CHAT_ID</b> per ricevere qui gli avvisi di guerra.`;
    return invia(env, chatId, testoStart);
  }

  // Comandi: in privato col bot, nel canale del clan, o ovunque finché TG_CHAT_ID non è impostato
  if (!privato && idCanale(env) && String(chatId) !== idCanale(env)) {
    if (COMANDI[comando])
      return invia(env, chatId, `⚠️ Questa chat non è quella salvata nel Worker.\nID di questa chat: <code>${chatId}</code>\nSalvalo come Secret <b>TG_CHAT_ID</b> su Cloudflare.`);
    return;
  }

  const fn = COMANDI[comando];
  if (!fn) return;
  let risposta;
  try {
    risposta = await fn(env, args, msg);
  } catch (e) {
    risposta = "⚠️ Qualcosa è andato storto nel leggere i dati del clan. Riprova tra poco.";
  }
  return rispondi(env, chatId, risposta);
}

// ---------- Avvisi automatici di guerra e CWL ----------

async function controllaGuerra(env, now) {
  const { ok, data: w } = await coc("/currentwar", env);
  if (!ok || !w.state || w.state === "notInWar") return;

  // salva il risultato nello storico (una volta sola per guerra)
  if (w.state === "warEnded") await registraGuerra(env, w, "guerra").catch(() => {});

  const prep = parseTime(w.preparationStartTime);
  const start = parseTime(w.startTime);
  const end = parseTime(w.endTime);
  const opp = esc(w.opponent.name);
  const chat = idCanale(env);

  if (appenaSuccesso(prep, now))
    return invia(env, chat, `🛡️ <b>Guerra trovata!</b>\nContro <b>${opp}</b>, ${w.teamSize} contro ${w.teamSize}.\nLa battaglia inizia ${ora(start)}.\n\nUsate /avversario per studiare l'avversario 🔍`);

  if (appenaSuccesso(start, now))
    return invia(env, chat, `⚔️ <b>La battaglia è iniziata!</b>\nContro <b>${opp}</b>. Avete tempo fino a ${ora(end)}.\nAttaccate tutti! 💪`);

  for (const h of PROMEMORIA_ORE) {
    if (w.state === "inWar" && appenaSuccesso(end - h * HOUR, now)) {
      const quando = h === 1 ? "Manca 1 ora" : `Mancano ${h} ore`;
      return invia(env, chat, `⏰ <b>${quando} alla fine della guerra!</b>\n${punteggio(w)}\n\n<b>Devono ancora attaccare:</b>\n${elencoMancanti(w)}`);
    }
  }

  if (appenaSuccesso(end + STEP, now)) {
    const r = esito(w);
    const titolo = r === "pari" ? "🤝 Pareggio" : r === "vinta" ? "🏆 Guerra vinta!" : "😞 Guerra persa";
    const mancati = chiManca(w);
    const coda = mancati.length ? `\n\nAttacchi non fatti: ${mancati.map((m) => esc(m.nome)).join(", ")}` : "";
    return invia(env, chat, `<b>${titolo}</b> contro <b>${opp}</b>\n${punteggio(w)}${coda}`);
  }
}

async function controllaCwl(env, now) {
  const c = await statoCwl(env);
  if (!c) return;
  const chat = idCanale(env);

  if (c.ended) await registraGuerra(env, c.ended, "cwl").catch(() => {});

  // Giornata 1 in preparazione: la Lega è iniziata
  const p = c.preparation;
  if (p && p.giornata === 1 && appenaSuccesso(parseTime(p.preparationStartTime), now))
    await invia(env, chat, `🎖️ <b>La Lega delle guerre tra clan è iniziata!</b>\n${c.giornate} giornate, 1 attacco a testa per giornata.\nGiornata 1 contro <b>${esc(p.opponent.name)}</b>: la battaglia inizia ${ora(parseTime(p.startTime))}.\n\nUsate /piano per formazione e bersagli 🧠`);

  const w = c.inWar;
  if (w) {
    const start = parseTime(w.startTime), end = parseTime(w.endTime);
    if (appenaSuccesso(start, now))
      await invia(env, chat, `⚔️ <b>CWL – Giornata ${w.giornata}/${c.giornate} iniziata!</b>\nContro <b>${esc(w.opponent.name)}</b>, ${w.teamSize} contro ${w.teamSize}. Avete tempo fino a ${ora(end)}.\nChi è in formazione ha <b>1 attacco</b>. 💪`);
    for (const h of PROMEMORIA_ORE_CWL) {
      if (appenaSuccesso(end - h * HOUR, now)) {
        const quando = h === 1 ? "Manca 1 ora" : `Mancano ${h} ore`;
        await invia(env, chat, `⏰ <b>CWL – ${quando} alla fine della giornata ${w.giornata}!</b>\n${punteggio(w)}\n\n<b>Devono ancora attaccare:</b>\n${elencoMancanti(w)}`);
      }
    }
  }

  const e = c.ended;
  if (e && appenaSuccesso(parseTime(e.endTime) + STEP, now)) {
    const r = esito(e);
    const titolo = r === "pari" ? "🤝 pareggiata" : r === "vinta" ? "🏆 vinta!" : "😞 persa";
    const mancati = chiManca(e);
    const coda = mancati.length ? `\n\nAttacchi non fatti: ${mancati.map((m) => esc(m.nome)).join(", ")}` : "";
    const fine = e.giornata === c.giornate ? "\n\n🎖️ <b>La Lega è finita!</b> Grazie a tutti per gli attacchi." : "";
    await invia(env, chat, `<b>CWL – Giornata ${e.giornata}/${c.giornate} ${titolo}</b>\nContro <b>${esc(e.opponent.name)}</b>\n${punteggio(e)}${coda}${fine}`);
  }
}

// ---------- Pagine di configurazione ----------

function pagina(titolo, corpo) {
  return new Response(
    `<!doctype html><html lang="it"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Bot del clan</title><body style="font-family:system-ui;padding:20px;max-width:560px;margin:auto;line-height:1.5"><h2>${titolo}</h2>${corpo}</body></html>`,
    { headers: { "content-type": "text/html; charset=utf-8" } }
  );
}

// Traduce l'errore di Supercell in una spiegazione con la soluzione
function spiegaErroreCoc(r) {
  const motivo = (r.data && r.data.reason) || "";
  const msg = esc((r.data && r.data.message) || "");
  const dettaglio = `<br><i>Risposta del gioco: errore ${r.status}${motivo ? " · " + esc(motivo) : ""}${msg ? " · " + msg : ""}</i>`;
  if (motivo === "accessDenied.invalidIp")
    return "La chiave non accetta l'indirizzo IP del ponte. Su developer.clashofclans.com crea una chiave nuova con l'IP indicato qui sotto (o 45.79.218.79) e aggiorna COC_TOKEN." + dettaglio;
  if (r.status === 403)
    return "La chiave non è valida (cancellata, scaduta o copiata male). Creane una nuova su developer.clashofclans.com con IP 45.79.218.79 e aggiorna COC_TOKEN." + dettaglio;
  if (r.status === 503 || motivo === "inMaintenance")
    return "Clash of Clans è in manutenzione. Non devi fare niente: tornerà da solo." + dettaglio;
  if (r.status === 429) return "Troppe richieste in poco tempo. Riprova tra qualche minuto." + dettaglio;
  if (r.status === 404) return "Clan non trovato: controlla CLAN_TAG in cima al codice." + dettaglio;
  return "Il ponte RoyaleAPI o i server di Supercell non rispondono. Di solito si risolve da solo: riprova più tardi." + dettaglio;
}

async function paginaStato(env, origin) {
  const v = (ok) => (ok ? "✅" : "❌");
  let coc_ok = false, coc_err = "";
  if (!env.COC_TOKEN) coc_err = "manca il Secret COC_TOKEN";
  else {
    let r;
    try {
      r = await coc("", env);
    } catch (e) {
      r = { ok: false, status: 0, data: {} };
    }
    coc_ok = r.ok;
    if (!r.ok) coc_err = spiegaErroreCoc(r);
  }
  let hook_ok = false;
  if (env.TG_BOT_TOKEN) {
    const info = await tg(env, "getWebhookInfo", {});
    hook_ok = !!(info.ok && info.result && info.result.url === origin + "/webhook");
  }
  let storico = "";
  if (env.STORICO) {
    const s = await leggiStorico(env);
    storico = ` — ${s.length} guerre salvate`;
  }
  const cron = "Ricordati il Cron Trigger <code>*/5 * * * *</code> in Settings → Trigger Events.";
  return pagina("Bot del clan #YJR2VR2P", `
    <p>${v(coc_ok)} Collegamento a Clash of Clans (COC_TOKEN)${coc_err ? `<br><small style="color:#b00">${coc_err}</small>` : ""}</p>
    <p>${v(!!env.TG_BOT_TOKEN)} Token del bot (TG_BOT_TOKEN)</p>
    <p>${v(hook_ok)} Bot in ascolto dei comandi ${hook_ok ? "" : `— <a href="/setup">premi qui per attivarlo</a>`}</p>
    <p>${v(!!env.TG_CHAT_ID)} Canale degli avvisi (TG_CHAT_ID)</p>
    <p>${env.STORICO ? "✅" : "➖"} Storico per /pannello e /collega (KV STORICO, facoltativo)${storico}</p>
    <p style="color:#666">${cron}</p>`);
}

async function setup(env, origin) {
  if (!env.TG_BOT_TOKEN) return pagina("Manca il token", "<p>Aggiungi prima il Secret <b>TG_BOT_TOKEN</b>, poi ricarica questa pagina.</p>");
  const r = await tg(env, "setWebhook", {
    url: origin + "/webhook",
    secret_token: await segreto(env),
    allowed_updates: ["message", "channel_post"],
  });
  await tg(env, "setChatMenuButton", { menu_button: { type: "web_app", text: "App clan", web_app: { url: origin + "/app" } } });
  await tg(env, "setMyCommands", {
    commands: [
      { command: "regole", description: "Le regole del clan" },
      { command: "attacco", description: "Consigli di attacco con IA" },
      { command: "guerra", description: "Stato della guerra" },
      { command: "mancanti", description: "Chi deve ancora attaccare" },
      { command: "scudi", description: "Scudi di guerra verdi e rossi" },
      { command: "cwl", description: "Riepilogo della Lega (CWL)" },
      { command: "piano", description: "Pianificatore CWL: formazione e bersagli" },
      { command: "avversario", description: "Analisi dell'avversario in guerra" },
      { command: "capitale", description: "Incursioni della Capitale" },
      { command: "classifica", description: "Classifica attacchi della Capitale" },
      { command: "pannello", description: "MVP, promozioni e membri a rischio" },
      { command: "donazioni", description: "Classifica donazioni" },
      { command: "membri", description: "Membri del clan" },
      { command: "nuovi", description: "Membri non ancora Anziani" },
      { command: "clan", description: "Informazioni sul clan" },
      { command: "rush", description: "Quanto è rushato un villaggio" },
      { command: "anno", description: "Il tuo anno su Clash in una card" },
      { command: "app", description: "Apri l'app del clan" },
      { command: "novita", description: "Le ultime novità del bot" },
      { command: "collega", description: "Collega il tuo tag" },
      { command: "aiuto", description: "Elenco comandi" },
    ],
  });
  return r.ok
    ? pagina("✅ Bot attivato", "<p>Se è la prima volta: aggiungi il bot al canale come amministratore e scrivi <b>/start</b>: ti risponderà con l'ID da salvare come <b>TG_CHAT_ID</b>.</p>")
    : pagina("❌ Errore", `<p>Telegram dice: ${esc(r.description || "token non valido")}</p>`);
}

// ---------- /attacco — testo da dare a IA insieme allo screenshot della base ----------
// Il bot non vede il layout della base nemica (l'API di Clash non lo dà): prepara un testo con il tuo
// villaggio, le truppe che i compagni possono donarti e il bersaglio. Lo incolli in una chat con IA
// insieme allo screenshot e IA ti spiega come attaccare.

const ANIMALI = new Set(["L.A.S.S.I", "Electro Owl", "Mighty Yak", "Unicorn", "Frosty", "Diggy", "Poison Lizard", "Phoenix", "Spirit Fox", "Angry Jelly", "Sneezy"]);
const ASSEDIO = new Set(["Wall Wrecker", "Battle Blimp", "Stone Slammer", "Siege Barracks", "Log Launcher", "Flame Flinger", "Battle Drill", "Troop Launcher"]);
const DONATORI_PER_TICK = 4; // quanti membri aggiorna il bot a ogni passaggio del Cron (ogni 5 minuti)

// Truppe e incantesimi di un giocatore che può donare (nome → livello). Eroi e animali non si donano.
function unitaDonabili(p) {
  const u = {};
  for (const x of [...casa(p.troops), ...casa(p.spells)]) {
    if (eSuper(x.name) || ANIMALI.has(x.name)) continue;
    u[x.name] = x.level;
  }
  return u;
}

// Tiene aggiornati (pochi membri per volta) i livelli di truppe di tutto il clan: servono per sapere cosa possono donarti
// ---------- Movimenti del clan: date di ingresso, uscite e rientri ----------
// L'API di Clash non dice quando un membro è entrato: il bot lo ricava da solo confrontando la lista dei membri
// a ogni passaggio del Cron (ogni 5 minuti). Nessun avviso nel gruppo: i dati si vedono solo nell'app.
// Per chi era già nel clan al primo avvio la data è una stima ("almeno dal…"), presa dallo storico giornaliero.

const MOVIMENTI_MAX = 5000; // il registro tiene tutto, di sempre; oltre questo numero di movimenti toglie i più vecchi

async function registraMovimenti(env, membriClan, now) {
  if (!env.STORICO || !membriClan || !membriClan.length) return;
  const attuali = new Map(membriClan.map((m) => [m.tag, m.name]));
  let db = await leggiJson(env, "movimenti", null);

  if (!db || !db.membri) {
    // primo avvio: chi c'è già non è "entrato adesso". Uso il primo giorno in cui compare nello storico giornaliero.
    const snaps = await leggiSnap(env);
    db = { init: now, membri: {}, log: [] };
    for (const [tag, nome] of attuali) {
      const i = snaps.findIndex((x) => x.m && x.m[tag]);
      const giorno = i >= 0 ? Date.parse(snaps[i].g + "T12:00:00Z") : now;
      // comparso dopo il primo giorno di storico = data vera (al giorno); presente dal primo giorno = "almeno dal"
      db.membri[tag] = { n: nome, dal: giorno, stima: i <= 0, volte: 1, uscito: null };
    }
    await env.STORICO.put("movimenti", JSON.stringify(db));
    return;
  }

  let cambiato = false;
  for (const [tag, nome] of attuali) {
    const x = db.membri[tag];
    if (!x) {
      db.membri[tag] = { n: nome, dal: now, stima: false, volte: 1, uscito: null };
      db.log.push({ t: now, tipo: "in", tag, n: nome });
      cambiato = true;
    } else if (x.uscito) {
      x.volte = (x.volte || 1) + 1;
      x.dal = now;
      x.stima = false;
      x.uscito = null;
      x.n = nome;
      db.log.push({ t: now, tipo: "rientro", tag, n: nome });
      cambiato = true;
    } else if (x.n !== nome) {
      x.n = nome;
      cambiato = true;
    }
  }
  for (const [tag, x] of Object.entries(db.membri)) {
    if (!attuali.has(tag) && !x.uscito) {
      x.uscito = now;
      db.log.push({ t: now, tipo: "out", tag, n: x.n });
      cambiato = true;
    }
  }
  if (!cambiato) return;
  db.log = db.log.slice(-MOVIMENTI_MAX);
  await env.STORICO.put("movimenti", JSON.stringify(db));
}

async function datiMovimenti(env) {
  const db = await leggiJson(env, "movimenti", null);
  if (!db || !db.membri) return { haKv: !!env.STORICO, avviato: null, log: [], rientrati: [] };
  return {
    haKv: true,
    avviato: db.init,
    log: [...db.log].reverse(), // tutti i movimenti, dal più recente
    rientrati: Object.entries(db.membri)
      .filter(([, x]) => x.volte > 1)
      .map(([tag, x]) => ({ tag, nome: x.n, volte: x.volte - 1, dal: x.dal, uscito: x.uscito }))
      .sort((a, b) => b.volte - a.volte || b.dal - a.dal),
  };
}

async function aggiornaDonatori(env) {
  if (!env.STORICO) return;
  const { ok, data: c } = await coc("", env);
  if (!ok || !c.memberList) return;
  await registraMovimenti(env, c.memberList, Date.now()).catch(() => {});
  await autoTaccuino(env, c.memberList, Date.now()).catch(() => {});
  let db = {};
  try {
    db = JSON.parse((await env.STORICO.get("donatori")) || "{}");
  } catch (e) {}
  const attuali = new Set(c.memberList.map((m) => m.tag));
  for (const t of Object.keys(db)) if (!attuali.has(t)) delete db[t];
  const lista = c.memberList
    .map((m) => ({ m, t: (db[m.tag] || {}).t || 0 }))
    .sort((a, b) => a.t - b.t)
    .slice(0, DONATORI_PER_TICK);
  const res = await Promise.all(lista.map((x) => giocatore(x.m.tag, env).then((r) => (r.ok ? r.data : null)).catch(() => null)));
  res.forEach((p, i) => {
    if (p) db[p.tag] = { n: p.name, d: lista[i].m.donations, t: Date.now(), u: unitaDonabili(p), w: p.warPreference };
  });
  await env.STORICO.put("donatori", JSON.stringify(db));
}

async function leggiDonatori(env) {
  if (env.STORICO) {
    try {
      const db = JSON.parse((await env.STORICO.get("donatori")) || "{}");
      if (Object.keys(db).length >= 5) return db;
    } catch (e) {}
  }
  // ancora nessun dato salvato (o niente KV): legge subito i 15 migliori donatori
  return inCache("donatori15", 30 * 60000, async () => {
    const { ok, data: c } = await coc("", env);
    if (!ok) return {};
    const top = [...c.memberList].sort((a, b) => b.donations - a.donations).slice(0, 15);
    const ps = await Promise.all(top.map((m) => giocatore(m.tag, env).then((r) => (r.ok ? r.data : null)).catch(() => null)));
    const db = {};
    ps.forEach((p, i) => {
      if (p) db[p.tag] = { n: p.name, d: top[i].donations, t: Date.now(), u: unitaDonabili(p) };
    });
    return db;
  });
}

// Cosa possono donarti i compagni (al LORO livello): più alto del tuo, oppure truppe che non hai ancora sbloccato
function donabili(db, mioTag, mie) {
  const per = {};
  let donatori = 0;
  for (const [tag, d] of Object.entries(db)) {
    if (tag === mioTag || !(d.d > 0)) continue;
    donatori++;
    for (const [nome, lv] of Object.entries(d.u || {})) {
      const x = per[nome] || (per[nome] = { lv: 0, chi: [] });
      if (lv > x.lv) {
        x.lv = lv;
        x.chi = [d.n];
      } else if (lv === x.lv && x.chi.length < 2) x.chi.push(d.n);
    }
  }
  const sup = [], nuove = [];
  for (const [nome, x] of Object.entries(per)) {
    const mio = mie.get(nome);
    if (mio == null) nuove.push(`${nomeIt(nome)} liv. ${x.lv} (${x.chi.join(", ")})`);
    else if (x.lv > mio) sup.push({ d: x.lv - mio, t: `${nomeIt(nome)}: tuo ${mio} → donabile ${x.lv} (${x.chi.join(", ")})` });
  }
  sup.sort((a, b) => b.d - a.d);
  return { sup: sup.map((x) => x.t), nuove, donatori };
}

// Guerra in corso (o CWL) e bersaglio scelto
async function bersaglioGuerra(env, bers, mioTag) {
  const a = await guerraAttiva(env).catch(() => ({ errore: true }));
  if (a.errore || a.w.state === "warEnded") return null;
  const w = a.w;
  const nemici = [...w.opponent.members].sort(perPosizione);
  const per = w.attacksPerMember || 2;
  const io = w.clan.members.find((m) => m.tag === mioTag);
  const info = {
    titolo: a.titolo,
    avversario: w.opponent.name,
    rimasti: io ? per - (io.attacks || []).length : null,
    liberi: nemici.filter((e) => ((e.bestOpponentAttack || {}).stars || 0) < 3).map((e) => ({ pos: e.mapPosition, th: e.townhallLevel, st: (e.bestOpponentAttack || {}).stars || 0 })),
    scelto: null,
  };
  const e = bers ? nemici.find((x) => x.mapPosition === bers) : null;
  if (e) {
    const r = await giocatore(e.tag, env).catch(() => null);
    info.scelto = { pos: e.mapPosition, th: e.townhallLevel, st: (e.bestOpponentAttack || {}).stars || 0, p: r && r.ok ? r.data : null };
  }
  return info;
}

const unita = (lista) => lista.map((x) => `${nomeIt(x.name)} ${x.level}/${x.maxLevel}`).join(", ");

// Costruisce il testo da incollare in una chat con IA
async function costruisciContesto(env, p, bers) {
  const th = p.townHallLevel;
  const [db, g] = await Promise.all([leggiDonatori(env), bersaglioGuerra(env, bers, p.tag)]);

  const troppe = casa(p.troops).filter((t) => !eSuper(t.name));
  const truppe = troppe.filter((t) => !ANIMALI.has(t.name) && !ASSEDIO.has(t.name));
  const assedio = troppe.filter((t) => ASSEDIO.has(t.name));
  const animali = troppe.filter((t) => ANIMALI.has(t.name));
  const eroi = casa(p.heroes).map((h) => {
    const cap = capEroe(h.name, th);
    return `${NOMI_EROI[h.name] || h.name} ${h.level}${cap ? "/" + cap : ""}`;
  });
  const equip = [...casa(p.heroEquipment)].sort((a, b) => b.level - a.level).slice(0, 12).map((x) => `${x.name} ${x.level}/${x.maxLevel}`);
  const mie = new Map([...casa(p.troops), ...casa(p.spells)].filter((x) => !eSuper(x.name) && !ANIMALI.has(x.name)).map((x) => [x.name, x.level]));
  const don = donabili(db, p.tag, mie);

  const sez = [];
  sez.push({ pr: 0, t: `Sono un giocatore di Clash of Clans con il Municipio ${th}. Ti allego lo screenshot di una base nemica da attaccare. Consigliami come attaccarla: da dove entrare, punti deboli, quale esercito usare, ordine di incantesimi, macchine d'assedio ed eroi. Usa solo ciò che trovi qui sotto e rispondi in italiano, passo per passo. Dimmi anche cosa non riesci a vedere dallo screenshot (trappole nascoste, truppe nel castello nemico) e dammi un piano di riserva.` });
  sez.push({ pr: 0, t: `IL MIO VILLAGGIO (livello/massimo):\nEroi: ${eroi.join(", ") || "nessuno"}\nTruppe: ${unita(truppe) || "nessuna"}\nIncantesimi: ${unita(casa(p.spells)) || "nessuno"}${assedio.length ? "\nMacchine d'assedio: " + unita(assedio) : ""}${animali.length ? "\nAnimali: " + unita(animali) : ""}` });
  if (equip.length) sez.push({ pr: 3, t: `Equipaggiamento degli eroi: ${equip.join(", ")}` });

  let dt = `TRUPPE CHE I COMPAGNI POSSONO DONARMI (arrivano al livello di chi le dona, ${don.donatori} donatori attivi controllati):`;
  if (don.sup.length) dt += `\nPiù forti delle mie: ${don.sup.slice(0, 10).join("; ")}`;
  if (don.nuove.length) dt += `\nChe non ho ancora sbloccato: ${don.nuove.slice(0, 8).join("; ")}`;
  if (!don.sup.length && !don.nuove.length) dt += "\nNessuna è più forte delle mie: posso chiedere le mie stesse truppe.";
  sez.push({ pr: 1, t: dt });

  if (g) {
    let bt = `LA GUERRA (${g.titolo}) contro ${g.avversario}.${g.rimasti != null ? ` Mi restano ${g.rimasti} attacchi.` : ""}`;
    if (g.scelto) {
      const e = g.scelto;
      const eEroi = e.p ? casa(e.p.heroes).map((h) => `${NOMI_EROI[h.name] || h.name} ${h.level}${capEroe(h.name, e.th) ? "/" + capEroe(h.name, e.th) : ""}`).join(", ") : "";
      bt += `\nBERSAGLIO: base n.${e.pos}, Municipio ${e.th}, già ${e.st} stelle.${eEroi ? `\nEroi nemici (livello/massimo del loro Municipio): ${eEroi}` : ""}`;
    } else {
      bt += `\nBasi non ancora a 3 stelle: ${g.liberi.slice(0, 15).map((x) => `n.${x.pos} (M${x.th}, ${x.st}★)`).join(", ") || "nessuna"}.`;
    }
    sez.push({ pr: 0, t: bt });
  }
  sez.push({ pr: 0, t: `COMPLETA TU: Obiettivo (2 o 3 stelle?): ... · Capienza del Castello del clan: ... · Cose che non ho a disposizione: ...` });

  // se è troppo lungo per Telegram, toglie prima le parti meno importanti
  let usa = sez.slice();
  const lungo = () => usa.map((x) => x.t).join("\n\n").length;
  for (const pr of [3, 1]) if (lungo() > 3300) usa = usa.filter((x) => x.pr !== pr);
  return { testo: usa.map((x) => x.t).join("\n\n"), base: g && g.scelto ? g.scelto.pos : null, guerra: !!g, liberi: g ? g.liberi : [] };
}

async function cmdAttacco(env, args, msg) {
  let bers = 0;
  const resto = [];
  for (const t of (args || "").trim().split(/\s+/).filter(Boolean)) {
    if (/^\d{1,2}$/.test(t)) bers = Number(t);
    else resto.push(t);
  }
  const g = await trovaGiocatore(env, resto.join(" "), msg, "attacco");
  if (g.errore) return g.errore;
  const c = await costruisciContesto(env, g.p, bers);
  const guida = c.guerra
    ? c.base
      ? `Bersaglio: base n.${c.base}.`
      : "Per includere una base della guerra scrivi per esempio <code>/attacco 5</code>."
    : "Nessuna guerra in corso: l'analisi sarà generica.";
  return [
    `🤖 <b>Attacco con IA</b> · ${esc(g.p.name)}`,
    guida,
    "",
    `1️⃣ Dopo questo messaggio <b>Allega lo screenshot della base nemica</b> (intera, ben visibile)`,
    `2️⃣ tagga @Francesco (~KRONOS~) e poi ci pensa lui ...MINGHIA `,
    "",
    `<pre>${esc(c.testo)}</pre>`,
    "",
    `<i>Le trappole nascoste e le truppe nel Castello nemico non si vedono: tieni sempre un piano di riserva.</i>`,
  ].join("\n");
}

// ---------- Mini App: l'app del clan dentro Telegram ----------
// La pagina dell'app (HTML, stile e script) sta nel blocco qui sotto, una riga di codice per riga di pagina.

// APP_HTML_BEGIN
const APP_HTML = [
  "<!doctype html>",
  "<html lang=\"it\" data-theme=\"dark\">",
  "<head>",
  "<meta charset=\"utf-8\">",
  "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1,viewport-fit=cover,user-scalable=no\">",
  "<title>App del clan</title>",
  "<script src=\"https://telegram.org/js/telegram-web-app.js\"></script>",
  "<style>",
  "@font-face{font-family:\"Lilita One\";font-style:normal;font-weight:400;font-display:swap;src:url(data:font/woff2;base64,d09GMgABAAAAACmwAA8AAAAAYAQAAClUAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAGhYbhFIcGAZgAIE8EQgKgaQMgYJtC4MuAAE2AiQDhlgEIAWDZAeDYwwHG7BMs6KGsl56RwaCjYMAWQujKFmbfvFfJm9KX9BJk6DJcUUJjKMEdj5chK6ho+JEFeSHUCatu/1+tRYeobFPcuH5fr/fr73PxU2bZTyS8cRQSd7w6dbM2n/tN03a/AzPu63nAGQIfD6gsAUUVFDEMXGxBAcg4p45Z9NVNvbZXDY0M63OsjkcdXV3Xd1orbuy6QlWXJjkyJ7wVatS9Ap3lv6fP2DNPR8SDSSEMEgTX0BYfj99U3NGOpyJiwLLB2QIEezu2NrkFJ96dVqVYV7y917ztysZ7lhSZBkhALRQho+f+v5STVuPDzVIQcZjQfY63PuqtUPLMCCNNPluN5lMdt1j/f1UpXqZdudCcbJZAVwAtYCWFSDpaTTvfynjd0qOM/a3O2xn7Y7JwnoFqCwAWu500zXm8SJQQAoYLsCs/r/7qS0LXSFn7KzrSQlgzDdJ4X0YsNCsxsKAUHN2V2Mti0lMH9sjh6k2s8N37vBEJBKSuCeTZDKdZpY8kaA38Qzmr9nvEO1YY4ww8Dzv6Rd/frrynfN1ESSELpxXT9VDNtO8bwsSRS9iEIG1AgL4Aq4iwt/tbg+8iUeMxdxPTRmwwQH4XHizv1UVNkUawRXIc+Hp/O/IX5Gnje3oDq5pNZPNhp/2qRJFzQJ/UnHGDXekeOKFL/4EEIRWjFQWtF9A03oBZcRJrII4GX+WYCBJpl6xZYER0fBJlzYkuY5QooySFaXQfiQEu0Wy+6RCXsHQgq0CIkAXMlwxUqxDcSAzCfGUYtBBYtoFBKlWSvaaTIESnRAmlX2flAypBTQQATqIhThK5YEIz+AhyOK6YniDjGJJpPlCfAeJsaSjZC/SLKi1hFvggjvJXyhIkbzKUAaDJ/Qll1i+ZkUF1Mrs164lI6BU1d2W1E1SutqbI2CuVCgpZp+ocJFU+CH/3RdAQcZUNR+rpeFQzQfvonKwFRCgVy0G2ICzyHsyvgHKsWAJyGB2t1sa/I41gVDch2S14RwBZsvvj2UI+d0YT7wJqDRAqOYC8605dNPh2k/hzoLDZi08ZupSv/b7J5lL57K5PK4TN4Cr5PYueDzS7CyARLbrn8di2UUw157LXMU/1X539sZu+cr/+x/85XuBEfTjCA5iP9ZjGYSPjp7zzIJMQ5HYWQhZroCcBmQtEP2ZlfgeZ8YR19nGG9xQ5HAFUNuIzCJLYe1isXDMwExKlN0kpcHz46Gog1BUdDCcsDkZHajjhKNMSqonRcVo3EUiRBt9Zem/qFocjqFPfkgB5r9EkqXAzT2sLJeyXxuGAygcmp9l/etYKc/4GgizRNy1S9oMk9F9tWzWfZjHEmXxggqnym9+Qz01ZSNsI/p775VXU6U7YI5K7wKSVhs9rpvRtgPXO35Ih5B8jvrDfFVurrkPEHEM+ByI3G9otYMrsKX2PwUXPfufDSOi0bqEToooQQAXd7dIbranXnqgX9s1rQVYV2UoLUBQRAmAVIsxh7fkxcP0o9rjHGFRQBIRtgCTfqccV+sVQREtv0ZZTkBU4pdFCEisKERiBXAR4FHacSQxySNTqRm2Xp8r+wRmYkP7PGOATfV/2paVrNLI00DsqCLmXDjDdL2DiTK3YMUZahj7TZbD75AZuv67lHJ1rF0YhiOwcfolJZYqP2UeunriEuMLkhqmao1QrmvZWMqNmRpqS9ZTuhzzfaa9WLCdwV/MYLooEnnOg4DDlkLSN3nAIVQczsi4ewyqy1mY1tv4tT/52sMAQhOQ6W7q+UvhC3m7IGmeq2MnHIHz85BsS8I0VpiW1BRKYnquMcRkpB4/CvJbLmS069T7kkY4dPJR/N3SV7GuNtMlaaoU9zzmm86tosC64FTGPxlw/TIRKghK3uhZyoXUx3S9Yb6/0xGYsAwHy1VIqqCxzGFAmlZnU4HipdockwbKnETWPXCBdXlIdknJoakgG0qqQMww2nF2KqKyM97sGub0pkbOgdhPCxSfao/+yMHENGZmPzgVkn/S+6OnfQohyPIJUQM5fPrCDZZYzQy0PoBkyKGKt+ovvNkJyS5gHtkz1Md6UEE4IO9Lugvj2wUOc2hqorscBO6EixmQDRIYfJe0MBqua/kNzkU1gKRdCIm1GNzIUW+zMCTp5mF25yGUFPfpIQdhOFUeBdk2LdC4KeEPBxw+bmxhezNcwHpHv39eUtbBRJ7bYvZTZmleR+qbWrsr7+CUf1yfp4scrFsKqgJf1+ZF5dPDt65FS7HIww1/d46ub4Jh2ByOTJSxY3dl+h9N9emYYbq6dxITVsZRbfiPZrXWtrllFR2c7oekig6cpbjiOVj1hBxw74VXaexwwU2PZj5iF2tCdV/XAgJU2i6BdxLnGp/TLFcby6gnOcAhEOgxXUN73HhHGr3XtaSkKnwd6yxhganGeQZOs2Pa+7Jcoj/Uxm1f/vFY5c9CQRaUP84kcZjWDJxl/8NaCfPjAj3t77qZLNB5rTaeCuWBUujJ7LOTMwTaEe1KCuGJaJuUjxRW+0pHwY4ZyOkhsoa0ECz3N0uaBoGjnyur4KZcNsaai94yh8xytXcOy3c+BX1TDlohcrxeYkxy2HFGbrvOVFTgq53w0oeyZsgete8JEZGoM6P/LArCpinZdFNxhqikbhaxkZjSYvsNziwSfaZP6Vhzi64/t7MoGsvzLbGlf5zQgf1fR55udjBxzuBh4/hLGZDkx1vsrh6hrf2mJnhkrvqlOQrEnGzV09wk4dJBRK8Hhk+GSboIF4QN+ZqLRhW8dKsuCP5Fi9M1Puk05bPSbF95D2dbIroAd1XJN12qd6oP6q5AKFI6UqZ7gEyvcktTU7Mei65ECAhdfB+S83JAsLT8KuBRNKmhRGd5hqOTWuKQo85WL0hk8u1ugeJnjamMPU7jCaxLN7cbo2J7UJdjcJtb3Em8almdDJJ2Os83vWLmPiTOFGtmemsRG29w3lmdmVE3s4M1S5I5fIRxovqnsa/6GTSK/Hn4+iNbGTfZT5xGrimQG6/oYM9pERudZ1Hnuy5quZ5aMVn8656Z6k9WnsNVSabLkF7Yw9B0l3zGJPUZfMvqfN0l68R4O31ZoKm7KckFZoAYmwiIN4iWjTHmUrKHg9KS5pCvY/fCS3STq2sHd8nmC3guZxySPSPplSfW68crEo8wOGuDgUz30Rxezt6LStcrhJ6StKcQ79NpEFhhTJItcDJa3qBdrvZi0wL7kAGNj0sOwoxM68Y6OczxJXE+aiPTs0qU5HlloHSzTLC78/EiWihendjM/sOjMY9taLKfCYzdX3IlPXyW7/nNGZC+z4SpwVC2m7BYIVP82LMYLHuLYrMiOpezfkh+6imteyiJRUiQDt9rX8338wfofrV/H5uMhRDuCNHfaYLWqSO51sQk3e5mGJ7ARuCXlUhO2Obq2TNLSBpNV/Qsd81bMTvU0H4Okh6zgdCSGr1eHG8FUxB5sDuQ6GyfDdPdt6dmnWc6GjkjfPSdhUsYeCqCMdtXUNm606AWkl/uFbg49og63s4Ta7ELKRYLGFu/C/+iFXarS+elz9yItZF5hs9H1HHig6QKONyUQXHTBoqbCo8f7XVt5D+jaFnCUEZn+EiBUhG9L+M9gYlqdZhzuNKYh+Tdq6NyGtxD2g4+/ukLeYP9YrYgzSgcecJWHsa7GpiguM+Y3uUyHSteYkwPVmY6+IBD8qEqX4HkU0m+nFhQkHSZ6bUVgQIDdHZWlARryQFNu8FI4s+u+9qrrS1vZzfXdN+IrQzn3EFwKlSeNnmb8ObG1M7y/E5IJjc57aB8Nd/ZmejkjmLp5D2sk6Sz93C/4WC1P6muwBYrDz09FDcf0j5VoO5uHTMu642m21vBxD/1uvMhs0PgN0Ww0b3G+KvHnZZ5phoIR+OyKtVCPOJkI2DlRI8WbRWqO9aKO0HCGVGB9aV2EHjmlB/VVU6/D1jT7G+zqWG60JKSYyKCIr8zcM+uMKvfqyTKGac9WYj3pW6JyLDrdqYKybP02M839gqcnU/0hiN/vjHLhMrHtqP5CK8jkdU5wJiKfyTLVzjz27nSdCpFgfOtDTgQ3byCxs4TEQxbA32ZrsIVbKNwWnqCsRQ+XIO6R25l+jkkk44m0cFid+BVo9h+EfJow0Cyeyh/OeVo/iCbznDA+nw/hHSf6Z2lPv0IgwzWVau+RFKqj+mY55a/VG5hI9NLi2L5OFdR2Xp3vsYzemsxB3DE1Y15jBVZhDiilMaW/FOBc+kzHXtP4PJ8JoKR2IpPHhA+EmpJPVAV2bTuDtPVseMdoW9mPwFhnKH8hvQsMw1ufFV8vLXwr85djhhnj+cIVL4LHZWmFhpQ8zsQU208w3a5FzD/2W5UPKbpwPlXlOrO2upP5zzlQSDXnEjvsCqQkLCUKvzOdnEm0HBJjYVPp+PXtJUitMhbBUgHv4Wn9FhSCX0+czsbf5rxBjltM0jkam79hru9VQtcXuaQTEBDhbB4EUkJ9m3D/19OorIlp0auIEGOABRnQYCoa77Ip+GTGTOQZkPLk37nrRMuRusJbtk90VB2IgoVTkqwx0ogRGTTkDE1pa8UBEC91O/LAyK3dIjFWSbGlJkYHhZJifr/e9iOX4e3k3J7rJKzBJ5kIU5rTmxTQcNQChq1aWD3Ec9309Xk30JY3FySln7FLkd+oTH5tn0g3SuabDxZ8InhChWNCxxWpE5hyW2UVW1s8ygjtyu3ZX8JOLw1Flan3Nle5fBhsvDhtlKssGMmYAhfjjb8Wee1V12AsDkcVrAkHlx6GOJkjGk4F6QIPb7ETP0p0OrRfPv8N4d0/T08TLAER4uxfv5GSdKuc5WdQrCOkqR3MIFapEDgy8x667aZya3v69p0q8KBh2xYyqEgLV60oS8pGvyl/l06+KX+6AWUuuFjZR+a55FONCMPBh7bfbG3GVjd3qSq60NJpjpqKer6rZHBmdQ2t31g6EPThyTKAntNTadjVSJwmiP9KLcA73iVMvMa/7UICMT4vwmsWSunWnLtoIJk57IlBSrFu2sX5gLp5bX5ViMLdcZ207N0SuWF8CxO/fHiUxxHMkQIc4GrlpqOc+cI+yUsmkGwrYxl2fmMwBv8+ZOUf24BgfXMlXSVBxrfc1pBfTcxCY2eS6ZoWXIS/utGxhR/xqGnfsFiRWL/PY2xEzS1rT4I45GMncCqKv3Nz7RaPhuwi6P/orGUqZcWsXH8d/8tAcfMgIFQjbfs9lEehHkLrgYc+QiHy/LIlGpFuPUkp5iJZP6TYDvR+KH2Bs8i9FkJNEpqWyF0PGp0oAo5ruwZSUNIWWr+10UVuoLWArRqrLOMoxL5pJ7dJfqm+hspsFX7LsbHkcsR8GubYdSICHUCuQITWwZur5skDU8yJy+TWBMkISyAfWst2zQnHxT6ujcMzriSWvQs8Rx4LfDbl25PKb67x2Vujd/eaDu7WI9zayS2ZKmTHLmtjFdQddPeNR6rMujkovM1juU10pW1Xev/W+wvmKMSplqe7zpZLmrsOk0YcPvfX2tZwuNzRHlVJp5V5TjqXErB/CKMihSJmvyFFG6ymOfr6mfvqDZIkxBlU7ibyZXV2dhAkqtS7WL3uHKOGnvKzeVS6VUwc8mcNRqX1WFOP2vKrD4Tlh7G2eqy9UhZ3zxX8TsxjlOnYa9fmzsxgru3SF4g9TmaZiudZUaV2E9esLdk+ruJ87BbPPUNBc/aKwbigoNVI3MrbtTlmKFQTnLT6YOSzGkp77EjRLSkhIOtu5mTwyR4gpTAd+IX/Lv6L4PRnTvt+OOFl92L3HqTwcHM3b3dzzGC35OHi8GXnemHipOHX/Mpb6Z6M3eDg8luve5FlrZ/+wGVoIFK8cQ5ZVXZaivHc1YhydqACu+KBPjiQ8hLVRaL+TeTS/IitFCt6kDdoP1gPgCZ8n37SS3BzOAW0v4+0uVJwvnLpL4D7fwH9rUT1K/O2EKxiPPvvNFJ8UJbBTWD66NLcBHy3wTuWKJGkcfQowjAykHpWNOhe3xwMMvTNYn91LjbESsAZ9FbhrO3HpvZOFi8pX8n3it+myzOKDNv8zKDHCJ0HXpTAtiZDjeJJCgGCwai+LaKXCfzo6cm5vWQZ6yyv0NZUY2LJLrHlxPrj+nDrqKUMZ8AHMZkqDdYrgoVEfxvWwpwOqZ7/xjjsL1LpJ+32JDSJhkr0asaC0JbZU0Z7TWt+vliwHPBrMeEgTasEc2ez8e3XO51jnVM/nWhbxWqDQFWHAbjNXfAgVOwiW6jxp0HEQ4lhc03ls/7K6TFl5CLt1ComZE2XEO8Gaz0gvyd2eDA91rvNFx9cGBeemFKWee85wv3bTq+a2rROrl4YK1RyomPluO4ZTiGCvjh9NdGZNZ7XlxnZzncJKYB0ZIhFaBNZPc0v+qoO5upUwTsmV9yrSEX/DSz1Cvdz53F87Jk+Sh5biWPqW9gT6JEKaSAxkM6fNTtcBa7qLLmlwXt/yzYuun84jvdB/zZdpnLckShHaFy1SYwrRKtxbcg0CvS+IA1xmFybaXu3AmZrz66MWGGjq2i5D+dfUjtfUYGr7aqGoIeNfsC87J6qQ+rRiafsmMXZL4xcfWRGdq5g5IH/rqoh50kOtUJtzCGrHqt+V0GTafEJlaUZ5icBBHq9a84bJwWo7iK3I3YbKO+/SCdGXip71L/ztHnT0+vHjhk0zQ/ibP/0fP5SoWqtHdtup69nM+4tpI43KbQZlZXZCzddajnLSvRqNz8oq+DKo6GHR3gBngZG6AsEkq487Yym9OTpb9a9e+yIdkc3I1KQXEYReJbSMBEFiZ5W4QlbK9LK38NxcPzsPnYf15yti9EZIby9a7kLwtIrnPVka7gpwtlIrVXPglx7TUUoDbujzD62fWcgnA4RgRZWC+JXbT/hOnw2YWAlUjrIe/dumvrwYqAPs8zM66UZIKvn/HM/lBQtxtWU7pwc3NHoBSeK1aBj3fiLKTb5VMGKCfywN5T0AA0XNUEbSQ2f8D/29D+RODXEa/agp13LDrxP8HZZoKVn7yBHrNy4NTxjYfOblBX0NUoMcuQALlV0IOj9Pti4guAkQhdg572PO2Haz3lGuVVzws8ZSXNgYIH1X25GqhYIBYUQwYo2UvslQwpctVQsWX6HMb6gE0SyyFKniL8J8NCNWtg+j28JfsQ72cvyBvO8wZfbSm9CsZsha5AoHG2VNueb2lxyP8q1dLtl3tOcOVnYuUDImgqo1ynvNxAKnOSiuaSvKirwRuQRCavaFwbOI/eusF2GV6L8cietqi67ZsEBZiM8oCswO75jvkYPHM5NhoNzBTKz217fH1JJ0ibCXpOLGbZVs8A+CQMbqH7h7OODjEOHS0Z6D+FD03YKo/LCzZvCzWDLosUcheP079mQWNNplz/rN7dMIjT2egIW2z53w0WLoCVepR9j4aWlOxP4xRFmChX33I3rNxeTu4+bhvMcdW8t+WMTEIP3/EM6mawe+5o63j96ZMxrmm/cujrEBl6QbgLiPzPLdXT7ECom3mvnmroX9BQHNHItrey4rsWt7/PE1BDqx9m31gfFltS29lkEZQJa/xjWQaQTiBfIk83QKWObo6l0CBSbS1o2Et+QL6ev3KexbZFlaecd/88OTJFmkcFmMOIeBtmeZR52DCcWsdKQCH614bkxtksxsgBecClsJon3VW0P2ZVdMFB/330BBSjSNKwLrjI1qElRUHSQh5hKBLv3zCkB9i1bbSSFWdjvT/piE6QYsOdO6A7rbiwsY5lRvlsTNquFSTacNoGlXvB0g3nqlkxKMfb2z9C+YM+O/JJb+/t9k7CcJoHI66DSARUynOLWEqpkkNlvtgX2cMWFtTlPrKU7XbtaLcGNv9FMUBOsu/HBqv5B+ajvb/PYiWygI4P47SrDU9RVB3L01WA1c7Pukd4nAiszrPx8Cz6foHa0/EUlwDI/OjqxA0zpHOh5M8+fUjtBcK1vzEg5HsPPhP7IpVoh2SM1Y4ksw17Fg1KigdCbLouG1NTtvAgoZqnYPvgXlU8yNLmFGh2nvfF0PEcJ/Rlap3j22imFHiM4A7ZnttLmvjQMW/Fm2ivmz7QtzN3Od8HtQXgzudsnfRfgst3VIWOzOt607ZycsFi1zbOVSmhL9+dA5yHCHqGGokk8GktTMmjQLGD89Ke3D213Z+bO9IYQ9xevzzPH0LiATTYQ//nUmfHuwUrr8zJ0+44qWIjuep3oK0pcLmdizO8h8rxcQCmMg9CO8GDWpxo2HajytHBOEQWCL0oJlKo2i40GzeAA0+yilo+LV78TCf7V1cf87PWbj0cGh3OjPIVsvfCSYq8kFU43rnTR8EkEr0Xfwh1lxJHulLBikowlPmgYxIsUU4eXOoF8DfCZhj1CjWMDFTcKzArB5y7iRxCUHRN8anzk9mr5xG1pb4rMEPI1aghIB4kpsRZYuZlHy/blDR/cq09HGNNzyzMfvjQ9ggO/IVC5+sBaj8hK84SBT5Y531ovswBGgrF9GE1NAcV58z3iHDHzHvr/0iP2n1VivWHSBoCM4g8IsfSRkmnNzNtOacZUYMrnxyOTisR4/pwDjI+RqoAtLkfW7qnmrs/NndPeWSOVI4AqyFUH8qKZ79EIn4YKGZhnCzDPTeVN8yUL44X/ieKhr4NWFCQC/PM4E+r1JKlbxe2P432arU9aDtSTzPmtG9/wf3n5N8CgAKolGQLZBSD6MSaEyo5zo9QSx0DRoUckt7TGm/rFATCBg1SdzaF4Nsiq9GVRK8v5NCpLpqqvTIGjAttUGR9khuKsks01e4uzEOAhMDF5Vihsz3JKlIO1juRvJ8YijVDPZAGCN9gD2IFMq79VBjmACaCzgtzGA/kKabBRXVWSmYFQLwXnkVoTN4xoswsYc/zosdtwPMt2rfFLuuJ+3130SPZI7dHDolPHZMSgJXEGBtNmUcxakHie1+3dQGNP5qeAGQ9ihYS5L1HfohaZkZ5VzypnbbIrkarkN5e2wH6LXbYWfNK+cY3oD315SZESQqSHD8OXEwo11o4BOWegAVn/zuEJWoYaBUulOCcQ4FO/wEeX0U7i+LgOUzbPEVPs+C9vUffl/TpZ0GzSq18EdbxzkGiksf9putdD+zg1sB8ESHzDnQHowM6enXfuDwl1J9CXRMVEj4rPz7t5PelD9DeCzY15daxp8kohT/Q/imwgXlvFZxoASX0E9EKtx7DevyRZW3llCKkTO54URMCQh0qDtbHnMwXmHwO9oNDVhv53uzw/z5u4d3KyQpgaML0LpPBFD+KvBSxcI3topVzbDSXDmoI18Ail1SE4e1BUpPAVVBMim8NWc/rNRpR8WZ8HI1Ki7MNImGKH2QH1fH6voZk8EKY2SdqZBly4ZUychy4v6W6TRETo8SPx3fFxPjOg41GBZ45gVcaDOaFuXq9F37MDe9p0HstSIiJ6aodwHsFeWYKeLlKZa5SLZUBn6mOC1DB0Xjq+0KzXahds1yPq84uZYihyUDSCsKSNyVtgippOpTgGCuHYPSHRUZih7yDkOFLFGYA3NhcgBHC/zGXg7SkQbLdWIVHCptQEsWJdvbReaRGe2rdrBJSesrrYtoZVIF7zpok+hwHQZbLfKOzX7goNdrjbzcVL21uZafFinBxcSRH63PeTSdlu7rSVVJ/0C9ELkH0oJcgnix7DAJMGY83bfpVFP2f1tb+ppbBltYjn+cwIhNzAW1Ci08xfP1ZB8JbpAxIIQg3RfeY9WFcB7AsUSzdEbYiWl5kb+fGLCE78drnfNJ6hCndsxvcSdALCaqHxcSNeJG5IPtVL/Xh3gtmuDMfzlu4tH15HpzfCZtbb3WWB2YMFD/oK/6r02knCFrj7ASqR4VtCInm9KeYvc5zkyrBd/g6WmDPCrdJx2XhbAmEgsp2TZCl0IHhAIQn9xiSlhuSdxmSl+N+Sz+nP5p+VA8yLdE16LyesYx6FitEZ3EqrDe7ajSTs+U3SsjjHjAprzFtFuoornMytUnRuVYQ3Y91GioQUHm6ACz/kQtgLoUDElbQpByCiz0G2UFFEz/QycGN3hiBhpodyJO63fg7+l6hlgwqiOhJhpN5R5IV5lk2B6vsi4wu01j/QaTaR9wdTj6/mwBGyMRIfdVQWVnhIXKnUiTrpMhQsF2Vvacd6QXeeyV5pQr/AsqXkavywfT9QuAC5tb7MBwoJym+ckeji63otV7sPg2eHghFN6P/lhKKCZtJQF3FnMf5ImKdbz0RPGTmw/UFcF778oVL8+D8erJ574WH1N4Htzr3HXxei9QiOUpcsMxGUTyigwVFp5x6LMHZdJDvl+dBH7VIR+x+DC/hJOTdNbf3yl1wKisgHiGi4D6EG7Q/IyQGU8iA71+0A7+TCjf6+qWUAbJcSh/uWb1Q7wJpn5++ckvVYQASm1DCWbyV1V6p8Awc5uk7wst2TJ8cmNskx5IK9HlnLTH5LLLiJfqJXBTXa8qxyTnvkjg0B0ZbtmpbtNQFzUUJ0KT4zTD7JCZ8QDYy3sSEziGaE+X5I0eulvHyA9LKPZXViMVyuC1bQ9rfxRNM1n6q4V8og5QTOce73iGz34LayvBsCcGajrJJpNj4DnSsxi8fUh0+u1Bb4W0RP0estWIqgc/9HJPYT1bTgYfv6yLpY0wENZNvxN8krODFd0CS+98fS7ESVKz7UIWncIdQLSMCBTdYXcxZ4Wyx8cX8k0QktEH8gRXSMiaEOoETJNeg7OmKpELn6/G2XLJ/4irVU4rxmiD9WFiAglwoxc0FnHhvzAzvPrVs+TPKcFtfmJx0gnSIEM02YJbtkoeWpNgthkE2/leNiqdekqilScrvFzLCQ0qqG+99ksxyhgdeAnjeyKZuliJLrpnh+HqyubyistLa1hXAZlNERYWZsP///TDaDN9lZflMMzN/WAJgnjo7s+DoULd3tEvsBqzTA1sS2TWuLL15oH9lwAJhdAkenmpLjejVlw5kH4gopK+YCHm5M9ALLzeVg4aj5Afke3UxywWZE2RdKrRXYqL4j/ASzHfkQAJOfpCc4tLhsdIhabhOgX8zGaPNPuW0wM/PJf66N1bPAyA5iU/LtkIbdiysrzuzCF1IQCywz7Ab6399ECxHx3g4iT/jY7jUkbVqgZhyHz/Gv6r84xf2lzERKMD149rzFuU9qkno880IZXvu31ZYnl75AsImmcaiCBjj5vgE1VigMwy9rR6nKhV5ZoYhx4Tir2a2GaaIFAJuV24/GVYfdHvtslZ9kNP+Hr4wlaJJz1ZtO+WDticE7asxnhba2fim+es1AnF6UY5627FwvPcjZnhIjluCiDSjnU4TiQSZIk/uIURN9e2jQfOWKZ3fDzFQmAjSZlZITgyuYNHjgwms/6EIZfGn8wf8QKqZ3H9Zk1Kve0rxewH4KxqiRG28x15a4laTMTYDqN+QAwgQvBCdTQRJsZ6u8T0EGd48KeO0/vsWcp5v4eDpRGZOjV1PeECiT3BMpYlo3X7ymZZ4ZFHbt7QVVjeMlWWaxZKAyrtyD/4HJxxSLrbfBjrNOoMrHE9DoAMIH46cDOw4IZEoPgnGjkmGDhRNHYrrEwiDayCC63wIfdemIlZb96CU/d/I1UiknJ8CLlF6YpgxPRTEF0jyDVFNF9+Exa6BUymMopHB3c/ClV+bu4slkd8XY3iNNyBv7p/iTU1/DBKdQ9S3Y10LGx/sJDjLVSDVOsh9eAcwMTqggQ9qYUxKiyVRxLPGw08ARLHiCpvi8U1YxZPwp77NGivfRxj3fGa1q2YmPixoW1yOM+6lmwTRuPTzzJ0ksSz0IWHPTONaD4Egf3ZqOsAjLMAfezNK4fm5J3n44i6kbfbpHjiRc2x4sfRABuUo5VS2JDUsYVuwOf9kuT003sLyO7/tzlH39Sf6Z+T28vM2ECLFk2YXQXfmaG0aMCiPu3RAa5ROoHM0MAFEiBPYPCpvR7ctA4lTk/C6c4wNYYETpL0KsWkvWDJ81VVzsk2N9BjlVc7IqcEnkLBQx6fCNjDOrYOfgd0TrVGIhqDkdw8Q+zim/ifcdTvQ7fi/0TozIQADJbg1+LT7KqyJxv/hiQ03ku10f2KsHC4okviqo/gMO6JdBv6MgDaKX08UZhD6PKJN9ltwljZnaVpIWC6JnnfwbOSB04tURSLwNg2qh95K4XL4Lrmc7Pb1JVwDoTaLdgQZgpx3IbeRakiECGG4JlOyUbhuja8pH7wS+Eq87DHmoo7MlO7WBOzKb2+VhPl0jmYZjaOZWTS6CLkA5O0HT7ss+f5Z6wnxpqvqkoxbJnaCca573gneWyvTbuR9YtxJwK5P/kgIdtbcfoYGze8s1037az8L2Cc+7ztbuxaeyuyJxCW1Cr/2/y6TGDpJn1q22WIbBQFku7Di10oaI/KOO80KXrI/e1Ft6CKE/e67ILGIrsOPsh+3qzNI+/+TOHaf9qoX6QjQqHDv0NYV8yBik2ppgCZogi6Tbdq3XUI3C7bu/9p4ISbZDP9Q6Fu2euv3P383Bt6PXouKUHjQZhK/WVImUXUBtG+QtVkhhLVfe3LtBPs99r7CWF14+YM9ZxnPwGAg6ktR+Gub10gyf57uCxZA3rokQWSlpQL2Y91d4ZTD1jdKIdD/Z2hFWLQI80o2RBd6Pcj4ra+Te1MnFMJuOBPA336s7XVBYjvePl1iFUkCXbtEMuvbectzl7L2UFvSvy6z6g2gJivmWbGvOcKRbKoS63Of1tW/5dzQSe4aPDTaGYPdo+jT93qtEy5RIf/rMopR/g3cgwq6d/GuUxBFZIRnLcdE1c9ITVZ0IiFZ2fCr7RnGZF2G3Iv2KGmiA6rEbYZf9kwCOZ+lMUkbHlLvHna9EF6T2th3KwO54MP92s7s5PUhNK0BFoCw+m9pDWcIQf+BNV8AeP5CX4Npb/EEd+JtBPBEQSYxWyeI9JVRbmPxxGOdy2UKSp9y9V9WSSDxhrAXJjkY79j4bSRWQr3DMrZHRhLGkjnqwTtbUniCnBzQRXzXIagfORGRi4dWX3IKwfcj+wIw8iaSIkAKW/nAKyXFzvEsQvjLIWw5gg6T54FdIZlvyLxPUil2i8g8BPIWtM6ROUh0S8jqImsEuwBuncMuhiwYy2kIncduLaw5R6kPqYLrPDk6n6FIkPOxO0JcC3fTaULgr54Uuw89b3SfoluPnDXRfiIRIpFgFweTSCQ5MjghchZE5wp2FtDtQfYcmhXguEShcdfvsJqHoFEwcodmMXY1ZlbMsOsockgi4vsSq/sSWg3Int6KiLzKqSFx+8bwEIyUR7FL3BsVtwVEmSiWyVcPLPNoCiI6HPF6C3CV3DE4W0bU75KehvEZmF4uVRHCWg5/8dtmEy8egnwhydbpRxrSnLut5BrCXimcLQ+OVkMYRFcTt7aJ7fV9JuUM02Q+pflYwpWwoH2w+3rBRCHsnbwcToBBTEhI35jOSw2HN784XSn2IYn2sYj1qNgIine5H4ViZkkLoF4F77wkRaJuCW/zmN5SAX6QtFMY6H99BfM5Ph1LoWDxii2IhgyiXCq2NToO9WSCFeJ4vX7OuYISIZTDJYo/+yWGRpmHO8wSN6JRl7gTjBf5WwmYUnOEKgTgnlgtR5Uil2qc+W5U0xxD5SkqoKSeWtSBiYpIyvJlmTzxildJqNx1uXhUkvSQMnRq2XCZ6Gpeo8fzik8uFwB353AXWEmyN8jjoFhXFqg1hzp2laSrQrkKje55Qaum5iIih7NWNdfNsbkLlDnFPB5aSaUdGrs5CuG6kb3IJs6Ie17vAwrRI6/uAarTlBsdtYXLJabjpawTc+H5b+FhyXGDdggZVa6f3Vnj3v1SonjhjQ+++OFPAIFAkIAhQ4GKHfbQoMOACQs2HLg4wIOPAEecECLCGRdcESMZz+rfgwcyPPHCGx988cOfAAIJQk4wIYQKE05BSUVNI4KWTqQo0WLoGRjFMoljFi9BoiTJUqRKky5Dpiw7LdJu1DrPdVhmic322zUr1i202r/+s9R6Xc77wwdbHPDJR9N2OOSqyw7LlmOFXNflueKa22646ZYX8k26Y9wRBd5b6Z4pdxV65Y1uxYqUKDVHmW3KVapQpVqtGnXqvdSgSaNmrVqM2G6uNvPM99pbJ/2i34D7HnrgqEHHDbvgmCEXdepz2hk/z5oN7z5q/4qkC2Xe4IUprf/GmTzibPvXeikAAA==) format(\"woff2\")}",
  ":root{--bg:#13284f;--bg2:#0c1a36;--card:#2b3760;--card2:#3a4a7c;--line:rgba(255,255,255,.16);--tx:#fff;--hint:#bccaf0;--gold:#ffd23f;--gold2:#f5a000;--ok:#7fe05a;--bad:#ff6352;--sheet:#1d2950;--bordo:#0b1226;--game:\"Lilita One\",\"Arial Rounded MT Bold\",\"Trebuchet MS\",sans-serif;--out:0 1px 0 #10162b,1px 0 0 #10162b,-1px 0 0 #10162b,0 -1px 0 #10162b,1px 1px 0 #10162b,-1px 1px 0 #10162b,1px -1px 0 #10162b,-1px -1px 0 #10162b,0 3px 0 rgba(0,0,0,.45);--outoro:0 1px 0 #6b3d00,1px 0 0 #6b3d00,-1px 0 0 #6b3d00,0 -1px 0 #6b3d00,1px 1px 0 #6b3d00,-1px 1px 0 #6b3d00,0 2px 0 rgba(0,0,0,.3)}",
  "*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}",
  "html,body{margin:0}",
  "html{background:#0c1a36}",
  "body{background:radial-gradient(130% 55% at 50% -10%,rgba(120,190,255,.5),transparent 62%),url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='40' height='40'%3E%3Cpath d='M20 3 37 20 20 37 3 20Z' fill='none' stroke='%23fff' stroke-opacity='.05' stroke-width='2'/%3E%3C/svg%3E\"),linear-gradient(180deg,#1f4380 0%,#15305e 38%,#0c1a36 100%);background-attachment:fixed;color:var(--tx);font:15px/1.4 -apple-system,BlinkMacSystemFont,\"Segoe UI\",Roboto,sans-serif;min-height:100vh;padding:0 14px calc(96px + env(safe-area-inset-bottom))}",
  "h1,h2,h3{margin:0;font-family:var(--game);font-weight:400;letter-spacing:.01em;text-shadow:var(--out)}",
  "button,input,select,textarea{font-family:inherit}",
  "/* intestazione con stemma */",
  ".top{display:flex;align-items:center;justify-content:space-between;gap:10px;margin:0 -14px 8px;padding:12px 16px 14px;background:linear-gradient(180deg,rgba(255,255,255,.16),rgba(255,255,255,0) 45%),linear-gradient(180deg,#3a74c9,#24529c);border-bottom:3px solid #0b1f45;box-shadow:inset 0 -3px 0 rgba(0,0,0,.18),0 6px 16px rgba(0,0,0,.35)}",
  ".brand{display:flex;align-items:center;gap:10px;min-width:0}",
  ".crest{flex:none;filter:drop-shadow(0 3px 0 rgba(0,0,0,.4))}",
  ".top .t{font:23px/1 var(--game);color:#fff;letter-spacing:.02em;text-shadow:var(--out)}",
  ".top .ts{font-size:12.5px;font-weight:700;color:#d7e6ff;margin-top:4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;text-shadow:0 1px 0 rgba(0,0,0,.45)}",
  ".ico{flex:none;width:44px;height:44px;border-radius:50%;border:2px solid #0d2a5c;background:linear-gradient(180deg,#8fd2ff,#4596ec 50%,#2c76d2);color:#fff;font:24px/1 var(--game);text-shadow:var(--out);box-shadow:inset 0 2px 0 rgba(255,255,255,.55),0 4px 0 #123a78;cursor:pointer}",
  ".ico:active{transform:translateY(3px);box-shadow:inset 0 2px 0 rgba(255,255,255,.55),0 1px 0 #123a78}",
  "/* pannelli */",
  ".card{background:linear-gradient(180deg,#36457a,#28345e);border:2px solid var(--bordo);border-radius:16px;padding:16px;margin:12px 0;box-shadow:inset 0 2px 0 rgba(255,255,255,.13),inset 0 -3px 0 rgba(0,0,0,.18),0 4px 0 rgba(0,0,0,.35)}",
  ".card .nm{font-size:17px}",
  ".hero{position:relative;background:linear-gradient(180deg,rgba(255,236,190,.22),rgba(255,255,255,0) 35%),repeating-linear-gradient(180deg,#9c6733 0 25px,#8b5a2b 25px 27px,#764920 27px 28px),#8b5a2b;border:3px solid #3e230c;border-radius:18px;padding:20px 18px 18px;margin:6px 0 16px;box-shadow:inset 0 0 0 2px #c98f4a,inset 0 5px 0 2px rgba(255,220,160,.22),0 5px 0 #2a1706,0 12px 20px rgba(0,0,0,.35);text-shadow:0 1px 0 rgba(0,0,0,.55)}",
  ".hero::before{content:\"\";position:absolute;inset:6px;pointer-events:none;background:radial-gradient(circle,#f6dfae 0 1.6px,#4a2a0c 2.2px 3.2px,transparent 3.6px) 0 0/8px 8px no-repeat,radial-gradient(circle,#f6dfae 0 1.6px,#4a2a0c 2.2px 3.2px,transparent 3.6px) 100% 0/8px 8px no-repeat,radial-gradient(circle,#f6dfae 0 1.6px,#4a2a0c 2.2px 3.2px,transparent 3.6px) 0 100%/8px 8px no-repeat,radial-gradient(circle,#f6dfae 0 1.6px,#4a2a0c 2.2px 3.2px,transparent 3.6px) 100% 100%/8px 8px no-repeat}",
  ".hero .muted,.hero .hsub{color:#ffe6bd}",
  ".hero #cd{font-family:var(--game);font-weight:400;font-size:19px;text-shadow:var(--out)}",
  ".hname{font:30px/1.1 var(--game);letter-spacing:.01em;text-shadow:var(--out)}",
  ".hsub{color:var(--hint);margin-top:4px;font-weight:600}",
  ".grid{display:grid;grid-template-columns:repeat(2,1fr);gap:10px;margin-top:14px}",
  ".stat{background:linear-gradient(180deg,#121a33,#1b2647);border:2px solid #070b17;border-radius:13px;padding:9px 12px 10px;box-shadow:inset 0 3px 7px rgba(0,0,0,.5),0 1px 0 rgba(255,255,255,.14);text-shadow:none}",
  ".stat b{display:block;font:23px/1.15 var(--game);font-weight:400;color:#fff;text-shadow:var(--out)}",
  ".stat span{font-size:12px;font-weight:600;color:var(--hint)}",
  "/* pulsanti a scelta */",
  ".chips{display:flex;gap:8px;overflow-x:auto;padding:4px 2px 10px;scrollbar-width:none}",
  ".chips::-webkit-scrollbar{display:none}",
  ".chip{flex:none;font:15px/1.1 var(--game);letter-spacing:.02em;color:#fff;text-shadow:0 1px 0 #10162b,1px 0 0 #10162b,-1px 0 0 #10162b,0 -1px 0 #10162b;background:linear-gradient(180deg,#7182b8,#4d5c93 50%,#41508a);border:2px solid #121a33;border-radius:12px;padding:8px 13px 9px;box-shadow:inset 0 2px 0 rgba(255,255,255,.3),0 3px 0 #0b1024;cursor:pointer}",
  ".chip.on{background:linear-gradient(180deg,#ffec85,#ffc61a 50%,#f2a300);border-color:#6e4100;text-shadow:var(--outoro);box-shadow:inset 0 2px 0 rgba(255,255,255,.65),0 3px 0 #8a5200}",
  ".chip:active{transform:translateY(2px);box-shadow:inset 0 2px 0 rgba(255,255,255,.3),0 1px 0 #0b1024}",
  ".chip:disabled{opacity:.45;cursor:default;transform:none}",
  "/* righe della classifica e degli elenchi */",
  ".row{display:flex;align-items:center;gap:12px;padding:10px 12px;background:linear-gradient(180deg,#3c4d84,#2f3c6a);border:2px solid var(--bordo);border-radius:14px;margin:9px 0;cursor:pointer;box-shadow:inset 0 2px 0 rgba(255,255,255,.14),0 3px 0 rgba(0,0,0,.4)}",
  ".row:active{transform:translateY(2px);box-shadow:inset 0 2px 0 rgba(255,255,255,.14),0 1px 0 rgba(0,0,0,.4)}",
  ".row[style*=\"cursor:default\"]:active{transform:none;box-shadow:inset 0 2px 0 rgba(255,255,255,.14),0 3px 0 rgba(0,0,0,.4)}",
  ".rk{width:34px;height:34px;flex:none;display:flex;align-items:center;justify-content:center;font:16px/1 var(--game);color:#fff;text-shadow:var(--out);background:radial-gradient(circle at 50% 30%,#6a7fbf,#2a3663);border:2px solid #0b1226;border-radius:50%;box-shadow:inset 0 2px 0 rgba(255,255,255,.28),0 2px 0 rgba(0,0,0,.35)}",
  ".rk.m{font-size:22px;background:none;border:0;box-shadow:none;text-shadow:none}",
  ".mid{flex:1;min-width:0}",
  ".nm{font-family:var(--game);font-size:16.5px;letter-spacing:.01em;text-shadow:0 1px 0 #10162b,0 0 2px #10162b;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
  ".sub{font-size:12.5px;color:var(--hint);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
  ".val{text-align:right;flex:none;min-width:64px}",
  ".val b{font:21px/1.1 var(--game);font-weight:400;display:block;text-shadow:var(--out)}",
  "/* barre stile esperienza */",
  ".bar{height:9px;border-radius:6px;background:#0a1124;border:1px solid #03060d;margin-top:6px;overflow:hidden;box-shadow:inset 0 2px 3px rgba(0,0,0,.6)}",
  ".bar i{display:block;height:100%;border-radius:5px;background:linear-gradient(180deg,#fff3a6 0,#ffd23f 40%,#f29a00 100%);box-shadow:inset 0 -1px 0 rgba(0,0,0,.2)}",
  "/* targhette */",
  ".pill{display:inline-block;font:12px/1 var(--game);letter-spacing:.03em;border-radius:7px;padding:3px 7px 4px;margin-left:6px;vertical-align:middle;color:#fff;background:linear-gradient(180deg,#7486bd,#4c5a90);border:1.5px solid #10162b;text-shadow:0 1px 0 #10162b,0 0 2px #10162b;box-shadow:inset 0 1px 0 rgba(255,255,255,.3)}",
  ".pill.l{background:linear-gradient(180deg,#ffe57a,#f2a800);border-color:#6e4100;text-shadow:0 1px 0 #6b3d00,0 0 2px #6b3d00}",
  ".pill.ok{background:linear-gradient(180deg,#a6ef72,#4fb02a);border-color:#1f4d0b;text-shadow:0 1px 0 #1f4d0b,0 0 2px #1f4d0b}",
  ".pill.bad{background:linear-gradient(180deg,#ff9384,#d63a2f);border-color:#5c0b0b;text-shadow:0 1px 0 #5c0b0b,0 0 2px #5c0b0b}",
  "/* titoli di sezione con i nastri */",
  ".sec{display:flex;align-items:center;gap:10px;font:18px/1 var(--game);letter-spacing:.03em;color:var(--gold);text-shadow:var(--out);margin:24px 2px 10px}",
  ".sec::before,.sec::after{content:\"\";flex:1;height:3px;border-radius:2px;background:linear-gradient(90deg,rgba(255,210,63,0),rgba(255,210,63,.75))}",
  ".sec::after{background:linear-gradient(90deg,rgba(255,210,63,.75),rgba(255,210,63,0))}",
  "/* punteggio della guerra */",
  ".score{display:flex;align-items:center;justify-content:center;gap:16px;margin:10px 0 6px}",
  ".score b{font:56px/1 var(--game);font-weight:400;color:#fff;text-shadow:0 2px 0 #10162b,2px 0 0 #10162b,-2px 0 0 #10162b,0 -2px 0 #10162b,2px 2px 0 #10162b,-2px 2px 0 #10162b,2px -2px 0 #10162b,-2px -2px 0 #10162b,0 6px 0 rgba(0,0,0,.4)}",
  ".score b::before{content:\"★\";font-size:32px;vertical-align:8px;margin-right:4px;color:var(--gold);text-shadow:var(--outoro)}",
  ".score span{font:30px/1 var(--game);color:#ffe6bd}",
  ".muted{color:var(--hint)}",
  ".center{text-align:center}",
  ".stars{letter-spacing:1px;font-size:17px;white-space:nowrap}",
  ".stars .f{color:var(--gold);text-shadow:0 1px 0 #6b3d00,0 0 1px #6b3d00}.stars .e{color:rgba(255,255,255,.25)}",
  ".miss{color:#ff8a7a;font-weight:800;font-size:13px}",
  ".empty{padding:34px 12px;text-align:center;color:var(--hint);font-weight:600}",
  "/* regole */",
  ".regola{display:flex;gap:12px;align-items:flex-start;padding:13px 14px;background:linear-gradient(180deg,#3c4d84,#2f3c6a);border:2px solid var(--bordo);border-radius:14px;margin:10px 0;box-shadow:inset 0 2px 0 rgba(255,255,255,.14),0 3px 0 rgba(0,0,0,.4)}",
  ".regola .rn{width:34px;height:34px;border-radius:50%;flex:none;display:flex;align-items:center;justify-content:center;font:18px/1 var(--game);color:#fff;text-shadow:var(--outoro);background:radial-gradient(circle at 38% 28%,#fff6bf,#ffd23f 40%,#e38f00 85%);border:2px solid #7a4a00;box-shadow:inset 0 -2px 0 rgba(0,0,0,.2),0 2px 0 #4a2c00}",
  ".regola .nm{white-space:normal}",
  ".rd{font-size:13.5px;color:#d3dcf7;margin-top:3px;white-space:pre-line}",
  "/* barra delle schede in legno */",
  ".tabs{position:fixed;left:0;right:0;bottom:0;display:flex;gap:3px;padding:9px 6px calc(8px + env(safe-area-inset-bottom));z-index:5;background:linear-gradient(180deg,rgba(255,230,180,.18),rgba(255,255,255,0) 45%),linear-gradient(180deg,#93602f,#7a4c23);border-top:3px solid #3e230c;box-shadow:inset 0 2px 0 #c98f4a,0 -6px 16px rgba(0,0,0,.4)}",
  ".tabs button{flex:1;min-width:0;background:none;border:2px solid transparent;border-radius:12px;color:#ffe9c4;font:11.5px/1.15 var(--game);letter-spacing:.02em;text-shadow:0 1px 0 #3e230c,1px 0 0 #3e230c,-1px 0 0 #3e230c,0 -1px 0 #3e230c;padding:5px 0 6px;cursor:pointer;transition:transform .15s ease-out;white-space:nowrap;overflow:hidden}",
  ".tabs button span{display:block;font-size:23px;line-height:1.15;filter:drop-shadow(0 2px 0 rgba(0,0,0,.35))}",
  ".tabs button.on{background:linear-gradient(180deg,#ffec85,#ffc61a 50%,#f2a300);border-color:#6e4100;color:#fff;text-shadow:var(--outoro);box-shadow:inset 0 2px 0 rgba(255,255,255,.65),0 4px 0 #5a3500;transform:translateY(-7px)}",
  "/* fogli che salgono dal basso */",
  ".sheet{position:fixed;inset:0;background:rgba(3,8,20,.62);z-index:10;display:none}",
  ".sheet.open{display:block}",
  ".panel{position:absolute;left:0;right:0;bottom:0;max-height:92vh;overflow-y:auto;background:linear-gradient(180deg,#2f3d70,#1d2950 160px);border:2px solid var(--bordo);border-top:4px solid #f2a300;border-radius:26px 26px 0 0;padding:14px 16px calc(24px + env(safe-area-inset-bottom));box-shadow:inset 0 2px 0 rgba(255,236,150,.35),0 -10px 30px rgba(0,0,0,.5);animation:su .25s cubic-bezier(.2,1.3,.4,1)}",
  "@keyframes su{from{transform:translateY(60px);opacity:.4}to{transform:none;opacity:1}}",
  ".grab{width:56px;height:8px;border-radius:5px;background:linear-gradient(180deg,#d39c58,#7a4b22);border:1px solid #3e230c;margin:0 auto 14px}",
  "/* scheda del giocatore */",
  ".ph{display:flex;gap:16px;align-items:center}",
  ".th{width:66px;height:66px;margin:4px;border-radius:50%;flex:none;display:flex;flex-direction:column;align-items:center;justify-content:center;background:radial-gradient(circle at 50% 30%,#5a70b3,#1f2a4d);border:3px solid #ffc61a;box-shadow:0 0 0 3px #6e4100,0 5px 0 3px rgba(0,0,0,.35),inset 0 3px 0 rgba(255,255,255,.22)}",
  ".th small{font:10px/1 var(--game);letter-spacing:.08em;color:#ffe6bd}",
  ".th b{font:27px/1 var(--game);font-weight:400;color:#fff;text-shadow:var(--out)}",
  ".hrow{margin:10px 0}",
  ".hrow .l{display:flex;justify-content:space-between;font-family:var(--game);font-size:15px;letter-spacing:.01em;text-shadow:0 1px 0 #10162b,0 0 2px #10162b}",
  "/* pulsanti grandi in rilievo */",
  ".btn{display:block;width:100%;text-align:center;text-decoration:none;border:2px solid #1f4a0a;border-radius:14px;padding:12px 12px 13px;font:18px/1.15 var(--game);letter-spacing:.02em;margin-top:12px;cursor:pointer;color:#fff;text-shadow:0 1px 0 #1f4a0a,1px 0 0 #1f4a0a,-1px 0 0 #1f4a0a,0 -1px 0 #1f4a0a,0 2px 0 rgba(0,0,0,.35);background:linear-gradient(180deg,#bdf266 0,#82d335 45%,#5cae20 100%);box-shadow:inset 0 2px 0 rgba(255,255,255,.55),inset 0 -3px 0 rgba(0,0,0,.14),0 4px 0 #2e6410,0 6px 10px rgba(0,0,0,.25)}",
  ".btn:active{transform:translateY(3px);box-shadow:inset 0 2px 0 rgba(255,255,255,.55),inset 0 -3px 0 rgba(0,0,0,.14),0 1px 0 #2e6410}",
  ".btn.s{border-color:#0d2a5c;text-shadow:0 1px 0 #0d2a5c,1px 0 0 #0d2a5c,-1px 0 0 #0d2a5c,0 -1px 0 #0d2a5c,0 2px 0 rgba(0,0,0,.35);background:linear-gradient(180deg,#8fd2ff,#4596ec 50%,#2c76d2);box-shadow:inset 0 2px 0 rgba(255,255,255,.5),inset 0 -3px 0 rgba(0,0,0,.14),0 4px 0 #154186,0 6px 10px rgba(0,0,0,.25)}",
  ".btn.s:active{box-shadow:inset 0 2px 0 rgba(255,255,255,.5),0 1px 0 #154186}",
  ".tiles{display:grid;grid-template-columns:repeat(2,1fr);gap:10px}",
  ".sk{height:64px;border-radius:14px;margin:10px 0;border:2px solid var(--bordo);background:linear-gradient(90deg,#28345c 0,#3c4d84 40%,#28345c 80%);background-size:200% 100%;animation:pl 1.3s linear infinite}",
  "@keyframes pl{from{background-position:100% 0}to{background-position:-100% 0}}",
  "input.q,textarea.q{width:100%;background:#0f1730;border:2px solid #34437a;color:var(--tx);border-radius:13px;padding:12px 14px;font-size:16px;margin:8px 0;outline:0;box-shadow:inset 0 3px 6px rgba(0,0,0,.45)}",
  "textarea.q{resize:vertical}",
  "input.q:focus,textarea.q:focus,.inp:focus{border-color:#ffc61a}",
  "input.q::placeholder,textarea.q::placeholder{color:#7f8fbf}",
  "svg text{font-family:inherit}",
  ".seg{display:inline-flex;flex:none;border:2px solid #0b1226;border-radius:11px;overflow:hidden;box-shadow:0 2px 0 rgba(0,0,0,.4)}",
  ".seg button{background:linear-gradient(180deg,#6a7bb2,#46558b);border:0;border-left:2px solid #0b1226;color:#fff;padding:7px 10px;font:14px/1 var(--game);text-shadow:0 1px 0 #10162b;cursor:pointer;min-width:42px}",
  ".seg button:first-child{border-left:0}",
  ".seg button.on{background:linear-gradient(180deg,#ffec85,#ffc61a 50%,#f2a300);text-shadow:var(--outoro)}",
  ".seg button:disabled{opacity:.5}",
  ".mini{background:linear-gradient(180deg,#8fd2ff,#4596ec 50%,#2c76d2);border:2px solid #0d2a5c;color:#fff;border-radius:10px;padding:5px 10px 6px;font:14px/1.1 var(--game);letter-spacing:.02em;text-shadow:0 1px 0 #0d2a5c,1px 0 0 #0d2a5c,-1px 0 0 #0d2a5c,0 -1px 0 #0d2a5c;box-shadow:inset 0 2px 0 rgba(255,255,255,.5),0 3px 0 #123a78;cursor:pointer;margin-top:4px;white-space:nowrap}",
  ".mini:active{transform:translateY(2px);box-shadow:inset 0 2px 0 rgba(255,255,255,.5),0 1px 0 #123a78}",
  "pre.ctx{white-space:pre-wrap;word-break:break-word;font:12px/1.45 ui-monospace,Menlo,Consolas,monospace;background:#0f1730;border:2px solid #34437a;border-radius:14px;padding:12px;max-height:38vh;overflow:auto;user-select:text;-webkit-user-select:text;margin:10px 0;box-shadow:inset 0 3px 6px rgba(0,0,0,.45)}",
  ".leg{display:flex;flex-wrap:wrap;gap:6px 14px;margin-top:8px;font-size:12.5px;font-weight:600;color:var(--hint)}",
  ".inp{background:#0f1730;border:2px solid #34437a;color:var(--tx);border-radius:10px;padding:8px 10px;font-size:15px;outline:0;min-height:38px;box-shadow:inset 0 2px 4px rgba(0,0,0,.4)}",
  ".frow{display:flex;gap:8px;align-items:center;margin:8px 0}",
  ".leg i{display:inline-block;width:11px;height:11px;border-radius:3px;margin-right:6px;border:1px solid rgba(0,0,0,.5)}",
  ".center[style*=\"text-transform:uppercase\"]{font-family:var(--game);font-weight:400;font-size:22px;letter-spacing:.04em!important;text-shadow:var(--outoro)}",
  "#stemma{display:flex;flex:none}",
  "img.crest{width:50px;height:50px;object-fit:contain}",
  "/* immagini del gioco: stemmi, leghe, etichette */",
  ".ctesta{display:flex;align-items:center;gap:14px}",
  ".cbadge{width:86px;height:86px;object-fit:contain;flex:none;filter:drop-shadow(0 4px 0 rgba(0,0,0,.45))}",
  ".etich{display:flex;flex-wrap:wrap;gap:6px;margin-top:12px}",
  ".eti{display:inline-flex;align-items:center;gap:5px;background:rgba(25,14,4,.5);border:1.5px solid #3e230c;border-radius:999px;padding:3px 10px 3px 4px;font:12.5px/1 var(--game);letter-spacing:.02em;color:#ffe9c4;text-shadow:0 1px 0 #000;box-shadow:inset 0 1px 0 rgba(255,230,180,.15)}",
  ".eti img{width:22px;height:22px;object-fit:contain}",
  ".vs{display:flex;align-items:center;justify-content:space-between;gap:6px;margin-top:12px}",
  ".vs .lato{flex:1;min-width:0;text-align:center}",
  ".vs .stm{display:block;margin:0 auto}",
  ".vs .stm.vuoto{display:flex}",
  ".vsx{flex:none;font:34px/1 var(--game);color:var(--gold);text-shadow:var(--outoro);transform:rotate(-6deg)}",
  ".vn{font:15px/1.15 var(--game);letter-spacing:.01em;color:#fff;text-shadow:var(--out);margin-top:6px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
  ".stm{object-fit:contain;flex:none;display:inline-flex;align-items:center;justify-content:center}",
  ".stm.big{width:88px;height:88px;filter:drop-shadow(0 4px 0 rgba(0,0,0,.45))}",
  ".stm.big.vuoto{font-size:58px}",
  ".stm.pic{width:42px;height:42px;filter:drop-shadow(0 2px 0 rgba(0,0,0,.4))}",
  ".stm.pic.vuoto{font-size:28px}",
  ".stm.mini2{width:28px;height:28px}",
  ".stm.mini2.vuoto{font-size:19px}",
  ".row.noi{border-color:#ffc61a;box-shadow:0 0 0 2px #6e4100,inset 0 2px 0 rgba(255,255,255,.14),0 3px 0 rgba(0,0,0,.4)}",
  ".gcwl{display:flex;align-items:center;gap:10px;padding:7px 0;border-bottom:1px solid var(--line)}",
  ".gcwl:last-child{border-bottom:0}",
  ".gcwl .gn{flex:none;width:18px;text-align:center;font:15px/1 var(--game);color:var(--gold);text-shadow:var(--outoro)}",
  ".gcwl .ris{flex:none;font:15px/1 var(--game);text-shadow:var(--out);white-space:nowrap}",
  ".lgi{width:30px;height:30px;object-fit:contain;vertical-align:-7px;margin-right:4px}",
  "/* grafici */",
  ".gcard{padding:14px 12px 12px}",
  ".gt{font-size:17px;margin:0 2px 10px}",
  ".gbox{position:relative;touch-action:pan-y;user-select:none;-webkit-user-select:none}",
  ".gbox svg{display:block;overflow:visible}",
  ".gbox text{font-weight:600}",
  ".gbox text.gv{font-family:var(--game);font-weight:400;paint-order:stroke;stroke:#0b1226;stroke-width:3px;stroke-linejoin:round}",
  ".gtip{position:absolute;top:2px;display:none;min-width:130px;max-width:210px;pointer-events:none;background:rgba(10,16,36,.95);border:2px solid #ffc61a;border-radius:12px;padding:7px 10px 8px;font-size:12px;box-shadow:0 6px 16px rgba(0,0,0,.5);z-index:2}",
  ".gtip b{display:block;font:14px/1.2 var(--game);font-weight:400;color:var(--gold);margin-bottom:3px;text-shadow:0 1px 0 #000}",
  ".gtip div{display:flex;align-items:center;gap:6px;white-space:nowrap;line-height:1.55;overflow:hidden}",
  ".gtip div i{width:9px;height:9px;border-radius:3px;flex:none}",
  ".gtip div span{margin-left:auto;padding-left:8px;font-family:var(--game)}",
  ".ln.anim{stroke-dasharray:1;stroke-dashoffset:1;animation:traccia 1s ease-out forwards}",
  "@keyframes traccia{to{stroke-dashoffset:0}}",
  ".ar.anim{animation:appari 1s ease-out}",
  "@keyframes appari{from{opacity:0}}",
  ".br.anim{transform-box:fill-box;transform-origin:50% 100%;animation:cresci .55s cubic-bezier(.2,1.3,.4,1) backwards}",
  "@keyframes cresci{from{transform:scaleY(0)}}",
  ".kpis{display:grid;grid-template-columns:repeat(2,1fr);gap:10px;margin:4px 0 12px}",
  ".kpis .stat b{font-size:21px}",
  ".filtri{padding:8px 12px}",
  ".frow2{display:flex;align-items:center;justify-content:space-between;gap:10px;margin:6px 0}",
  ".frow2 .fl{font:14px/1 var(--game);color:#ffe6bd;text-shadow:var(--out);flex:none}",
  ".frow2 .seg{max-width:100%;overflow-x:auto;scrollbar-width:none}",
  ".frow2 .seg::-webkit-scrollbar{display:none}",
  ".leg{display:flex;flex-wrap:wrap;gap:6px;margin-top:10px}",
  ".lg{display:inline-flex;align-items:center;background:rgba(0,0,0,.28);border:1px solid rgba(255,255,255,.14);border-radius:999px;color:var(--tx);font:600 12px/1.2 -apple-system,BlinkMacSystemFont,\"Segoe UI\",Roboto,sans-serif;padding:4px 10px 4px 8px;cursor:pointer}",
  ".lg.off{opacity:.38;text-decoration:line-through}",
  ".gmed{text-align:right;font-size:11.5px;font-weight:600;color:var(--hint);margin-top:2px}",
  ".gdet{margin-top:10px;font-size:13px;text-align:center;min-height:18px}",
  ".gdet b{font-family:var(--game);font-weight:400;color:var(--gold)}",
  "/* previsione e replay */",
  ".prob{margin-top:14px;background:rgba(10,16,36,.55);border:2px solid #3e230c;border-radius:14px;padding:10px 12px;text-shadow:none}",
  ".prob .pt{display:flex;align-items:baseline;justify-content:space-between;gap:8px}",
  ".prob .pv{font:30px/1 var(--game);text-shadow:var(--out)}",
  ".prob .pl{font:14px/1.2 var(--game);color:#ffe6bd;text-shadow:var(--out)}",
  ".prob .pb{display:flex;height:12px;border-radius:7px;overflow:hidden;border:2px solid #03060d;margin:8px 0 6px;background:#0a1124}",
  ".prob .pb i{display:block;height:100%}",
  ".prob .ps{font-size:12.5px;color:#ffe6bd;font-weight:600}",
  ".panel.full{height:92vh;padding-bottom:0}",
  ".rptop{position:sticky;top:-14px;z-index:4;margin:-14px -16px 0;padding:14px 16px 8px;background:linear-gradient(180deg,#30407a,#2b3970);border-bottom:2px solid #0b1226;box-shadow:0 6px 12px rgba(0,0,0,.3)}",
  ".rptit{font:18px/1.15 var(--game);text-shadow:var(--out);text-align:center}",
  ".rptit small{display:block;font:600 12px/1.3 -apple-system,BlinkMacSystemFont,\"Segoe UI\",Roboto,sans-serif;color:var(--hint);text-shadow:none;margin-top:2px}",
  ".rpsc{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:10px}",
  ".rpsc .lt{display:flex;align-items:center;gap:8px;flex:1;min-width:0}",
  ".rpsc .lt.r{flex-direction:row-reverse;text-align:right}",
  ".rpsc img,.rpsc .vuoto{width:40px;height:40px;object-fit:contain;flex:none;font-size:28px;display:flex;align-items:center;justify-content:center}",
  ".rpsc b{display:block;font:28px/1 var(--game);font-weight:400;text-shadow:var(--out)}",
  ".rpsc b::before{content:\"★ \";color:var(--gold);font-size:20px;vertical-align:3px;text-shadow:var(--outoro)}",
  ".rpsc span{font-size:12px;font-weight:700;color:var(--hint)}",
  ".rpsc .mz{flex:none;text-align:center;font:13px/1.2 var(--game);color:#ffe6bd;text-shadow:var(--out)}",
  ".rpcard{margin-top:10px;min-height:52px;background:rgba(10,16,36,.6);border:2px solid #0b1226;border-radius:12px;padding:7px 10px;font-size:13px;line-height:1.4}",
  ".rpcard b{font-family:var(--game);font-weight:400;letter-spacing:.01em}",
  ".rpcard .nuove{color:var(--ok);font-weight:800}",
  ".rpcard.loro{border-color:#7a1d16}",
  ".rpcard.noi{border-color:#6e4100}",
  ".rpmap{display:block;margin:6px 0 4px;overflow:visible}",
  ".rpmap .rpn{font:11px var(--game);fill:#fff;paint-order:stroke;stroke:#0b1226;stroke-width:3px;stroke-linejoin:round}",
  ".rpmap .rps{font-size:10px;font-weight:700;fill:var(--gold);paint-order:stroke;stroke:#0b1226;stroke-width:2.5px}",
  ".rpmap .rpth{font:14px var(--game);fill:#fff;paint-order:stroke;stroke:#0b1226;stroke-width:3px;pointer-events:none}",
  ".rpmap .rpcol{font:13px var(--game);fill:var(--gold);paint-order:stroke;stroke:#0b1226;stroke-width:3px}",
  ".rpmap .rpc{stroke:#0b1226;stroke-width:2.5px;transition:opacity .3s,fill .3s}",
  ".rpb.ko .rpc{opacity:.35}",
  ".rpb.ko .rpth{opacity:.5}",
  ".rpb.att .rpc{stroke:#fff;stroke-width:3.5px}",
  ".rpb.dif .rpc{stroke:var(--gold);stroke-width:3.5px}",
  ".rpfr{fill:none;stroke-linecap:round}",
  ".rpfr.anim{stroke-dasharray:1;stroke-dashoffset:1;animation:traccia var(--dur,.6s) ease-out forwards}",
  ".rpbum{font:15px var(--game);fill:var(--gold);paint-order:stroke;stroke:#3a2200;stroke-width:3px;animation:bum var(--dur2,1s) ease-out forwards}",
  "@keyframes bum{0%{opacity:0;transform:translateY(6px) scale(.6)}25%{opacity:1;transform:translateY(-4px) scale(1.15)}70%{opacity:1}100%{opacity:0;transform:translateY(-16px)}}",
  ".rpbum{transform-box:fill-box;transform-origin:50% 50%}",
  ".rponda{fill:none;stroke:var(--gold);stroke-width:3;transform-box:fill-box;transform-origin:50% 50%;animation:onda .7s ease-out forwards}",
  "@keyframes onda{from{opacity:1;transform:scale(.6)}to{opacity:0;transform:scale(1.8)}}",
  ".rpctl{position:sticky;bottom:0;z-index:4;margin:8px -16px 0;padding:8px 16px calc(12px + env(safe-area-inset-bottom));background:linear-gradient(180deg,#7a4c23,#5c3818);border-top:3px solid #3e230c;box-shadow:inset 0 2px 0 #c98f4a,0 -6px 14px rgba(0,0,0,.35)}",
  ".rpbtns{display:flex;align-items:center;justify-content:center;gap:10px}",
  ".rpbtns button{width:42px;height:42px;border-radius:50%;border:2px solid #0d2a5c;background:linear-gradient(180deg,#8fd2ff,#4596ec 50%,#2c76d2);color:#fff;font:17px/1 var(--game);text-shadow:var(--out);box-shadow:inset 0 2px 0 rgba(255,255,255,.5),0 3px 0 #123a78;cursor:pointer;padding:0}",
  ".rpbtns button:active{transform:translateY(2px);box-shadow:inset 0 2px 0 rgba(255,255,255,.5),0 1px 0 #123a78}",
  ".rpbtns .play{width:56px;height:56px;font-size:24px;border-color:#6e4100;background:linear-gradient(180deg,#ffec85,#ffc61a 50%,#f2a300);box-shadow:inset 0 2px 0 rgba(255,255,255,.65),0 4px 0 #8a5200;text-shadow:var(--outoro)}",
  ".rpbtns .vel{width:auto;min-width:46px;border-radius:12px;padding:0 8px;font-size:15px}",
  ".rpsl{-webkit-appearance:none;appearance:none;width:100%;height:14px;border-radius:8px;border:2px solid #2a1706;outline:0;margin:4px 0 10px;background:linear-gradient(90deg,#ffc61a var(--p,0%),#1a1206 var(--p,0%));box-shadow:inset 0 2px 3px rgba(0,0,0,.5)}",
  ".rpsl::-webkit-slider-thumb{-webkit-appearance:none;appearance:none;width:28px;height:28px;border-radius:50%;background:radial-gradient(circle at 38% 30%,#fff6bf,#ffd23f 45%,#e38f00 85%);border:2px solid #6e4100;box-shadow:0 2px 0 #4a2c00;cursor:pointer}",
  ".rpsl::-moz-range-thumb{width:26px;height:26px;border-radius:50%;background:radial-gradient(circle at 38% 30%,#fff6bf,#ffd23f 45%,#e38f00 85%);border:2px solid #6e4100;cursor:pointer}",
  ".rplab{display:flex;justify-content:space-between;font:13px/1 var(--game);color:#ffe9c4;text-shadow:0 1px 0 #3e230c,0 0 2px #3e230c}",
  ".rpprob{padding:12px 12px 10px}",
  ".rpprob .gt{display:flex;justify-content:space-between;align-items:baseline;gap:8px}",
  ".rpprob .gt b{font-weight:400;color:var(--gold)}",
  ".rparch .row{margin:7px 0}",
  "</style>",
  "</head>",
  "<body>",
  "<div class=\"top\"><div class=\"brand\"><span id=\"stemma\"><svg class=\"crest\" viewBox=\"0 0 48 54\" width=\"42\" height=\"47\" aria-hidden=\"true\"><defs><linearGradient id=\"crO\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"1\"><stop offset=\"0\" stop-color=\"#fff0a0\"/><stop offset=\".5\" stop-color=\"#ffc61a\"/><stop offset=\"1\" stop-color=\"#d98a00\"/></linearGradient><linearGradient id=\"crR\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"1\"><stop offset=\"0\" stop-color=\"#ef5245\"/><stop offset=\"1\" stop-color=\"#8e1414\"/></linearGradient></defs><path d=\"M24 2 44 9v17c0 13-9 22-20 26C13 48 4 39 4 26V9Z\" fill=\"url(#crO)\" stroke=\"#3a2200\" stroke-width=\"2.5\" stroke-linejoin=\"round\"/><path d=\"M24 7.5 39 13v13c0 10-7 17.5-15 21-8-3.5-15-11-15-21V13Z\" fill=\"url(#crR)\"/><g stroke-linecap=\"round\"><path d=\"M15 15 31 35M33 15 17 35\" stroke=\"#2a1600\" stroke-width=\"5\"/><path d=\"M15 15 31 35M33 15 17 35\" stroke=\"#eef3ff\" stroke-width=\"2.6\"/><path d=\"M27 36.3 34 30.7M21 36.3 14 30.7\" stroke=\"#2a1600\" stroke-width=\"4.4\"/><path d=\"M27 36.3 34 30.7M21 36.3 14 30.7\" stroke=\"#ffd23f\" stroke-width=\"2.4\"/><path d=\"M31.5 35.6 35 40M16.5 35.6 13 40\" stroke=\"#5a3512\" stroke-width=\"3\"/></g><circle cx=\"35.6\" cy=\"40.8\" r=\"2\" fill=\"#ffd23f\" stroke=\"#2a1600\"/><circle cx=\"12.4\" cy=\"40.8\" r=\"2\" fill=\"#ffd23f\" stroke=\"#2a1600\"/><path d=\"M24 9.5l1.6 3.3 3.6.5-2.6 2.5.6 3.6-3.2-1.7-3.2 1.7.6-3.6-2.6-2.5 3.6-.5Z\" fill=\"#ffd23f\" stroke=\"#6b3d00\" stroke-width=\".8\"/></svg></span><div style=\"min-width:0\"><div class=\"t\">App del clan</div><div class=\"ts\" id=\"tsub\">Il villaggio del clan</div></div></div><button class=\"ico\" id=\"rf\" aria-label=\"Aggiorna\">↻</button></div>",
  "<div id=\"view\"></div>",
  "<div class=\"tabs\" id=\"tabs\">",
  "  <button data-t=\"regole\"><span>📜</span>Regole</button>",
  "  <button data-t=\"clan\"><span>👥</span>Clan</button>",
  "  <button data-t=\"guerra\"><span>⚔️</span>Guerra</button>",
  "  <button data-t=\"scudi\"><span>🛡️</span>Scudi</button>",
  "  <button data-t=\"grafici\"><span>📈</span>Grafici</button>",
  "  <button data-t=\"io\"><span>🙋</span>Io</button>",
  "</div>",
  "<div class=\"sheet\" id=\"sheet\"><div class=\"panel\" id=\"panel\"></div></div>",
  "<script>",
  "(function () {",
  "  var tg = window.Telegram && window.Telegram.WebApp;",
  "  var INIT = (tg && tg.initData) || \"\";",
  "  if (tg) {",
  "    try { tg.ready(); tg.expand(); } catch (x) {}",
  "    // l'app ha sempre il suo aspetto \"da villaggio\": la barra di Telegram si colora in tinta",
  "    try { tg.setHeaderColor(\"#3a74c9\"); tg.setBackgroundColor(\"#0c1a36\"); if (tg.setBottomBarColor) tg.setBottomBarColor(\"#835427\"); } catch (x) {}",
  "  }",
  "  // Pagina che si apre per prima. Per partire dal clan invece delle regole scrivi \"clan\" al posto di \"regole\".",
  "  var PAGINA_INIZIALE = \"regole\";",
  "  var S = { home: null, regole: null, storia: null, scudi: null, fs: \"tutti\", tab: PAGINA_INIZIALE, ord: \"punteggio\", grafico: \"don\", io: null };",
  "  var COL = [\"#ffd23f\", \"#5cc8ff\", \"#7fe05a\", \"#ff6b5b\", \"#e27bff\", \"#ff9f40\", \"#4ee6d0\", \"#ff7ad9\", \"#b8c4ff\", \"#c6e86a\"];",
  "  var RUOLI = { leader: \"Capo\", coLeader: \"Co-capo\", admin: \"Anziano\", member: \"\" };",
  "  var view = document.getElementById(\"view\");",
  "",
  "  function e(s) { return String(s == null ? \"\" : s).replace(/[&<>\"]/g, function (c) { return { \"&\": \"&amp;\", \"<\": \"&lt;\", \">\": \"&gt;\", '\"': \"&quot;\" }[c]; }); }",
  "  function n(x) { return Number(x || 0).toLocaleString(\"it-IT\"); }",
  "  function cp(x) {",
  "    x = Number(x || 0);",
  "    if (x >= 1e9) return (x / 1e9).toFixed(1).replace(\".\", \",\") + \" Mld\";",
  "    if (x >= 1e6) return (x / 1e6).toFixed(1).replace(\".\", \",\") + \" Mln\";",
  "    return n(x);",
  "  }",
  "  function kf(x) { return x >= 10000 ? Math.round(x / 1000) + \"k\" : cp(x); }",
  "  function tick() { try { tg.HapticFeedback.selectionChanged(); } catch (x) {} }",
  "  function api(path, opt) {",
  "    opt = opt || {};",
  "    opt.headers = Object.assign({ \"X-Init-Data\": INIT }, opt.headers || {});",
  "    return fetch(path, opt).then(function (r) {",
  "      return r.json().then(function (j) { if (!r.ok) throw new Error(j.errore || \"Errore\"); return j; });",
  "    });",
  "  }",
  "  function dur(ms) {",
  "    if (ms <= 0) return \"0 min\";",
  "    var m = Math.floor(ms / 60000), h = Math.floor(m / 60), d = Math.floor(h / 24);",
  "    if (d >= 1) return d + \" g \" + (h % 24) + \" h\";",
  "    return h ? h + \" h \" + (m % 60) + \" min\" : m + \" min\";",
  "  }",
  "  function dmy(g) { var p = String(g).split(\"-\"); return p.length === 3 ? p[2] + \"/\" + p[1] : g; }",
  "  function dt(ms) { var d = new Date(ms); return (\"0\" + d.getDate()).slice(-2) + \"/\" + (\"0\" + (d.getMonth() + 1)).slice(-2); }",
  "  function dataLunga(ms) { return new Date(ms).toLocaleDateString(\"it-IT\", { day: \"numeric\", month: \"long\" }); }",
  "  function dataOra(ms) { return new Date(ms).toLocaleString(\"it-IT\", { day: \"numeric\", month: \"short\", hour: \"2-digit\", minute: \"2-digit\" }); }",
  "  function volteTxt(v) { return v === 1 ? \"1 volta\" : v + \" volte\"; }",
  "  // \"nel clan da 12 giorni\" · per chi c'era già prima del registro la data è una stima (\"almeno\")",
  "  function ingresso(m) {",
  "    if (!m.dal) return \"\";",
  "    var g = Math.floor((Date.now() - m.dal) / 86400000), t;",
  "    if (m.stima) t = g < 1 ? \"nel clan da prima del registro\" : \"nel clan da almeno \" + (g === 1 ? \"1 giorno\" : g + \" giorni\");",
  "    else t = g < 1 ? \"entrato oggi\" : g === 1 ? \"entrato ieri\" : \"nel clan da \" + g + \" giorni\";",
  "    if (m.volte > 1) t += \" · 🔁 rientrato \" + volteTxt(m.volte - 1);",
  "    return \"📅 \" + t;",
  "  }",
  "  function skel() { return '<div class=\"sk\"></div><div class=\"sk\"></div><div class=\"sk\"></div><div class=\"sk\"></div>'; }",
  "  function errore(m) { return '<div class=\"empty\">⚠️<br>' + e(m) + '<br><br><button class=\"chip on\" onclick=\"location.reload()\">Riprova</button></div>'; }",
  "",
  "  /* ---------- grafici disegnati a mano: tocca o trascina il dito per leggere i valori ---------- */",
  "  var CH = {}, chN = 0;",
  "  function f1(x) { return String(Math.round(x * 10) / 10); }",
  "  function passo(r, k) { var g = r / k, p = Math.pow(10, Math.floor(Math.log(g) / Math.LN10)), f = g / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p; }",
  "  // linea morbida che non \"sfora\" i valori veri (curva monotona)",
  "  function curva(p) {",
  "    var k = p.length, d = [], m = [], i;",
  "    if (k < 2) return k ? \"M\" + f1(p[0][0]) + \" \" + f1(p[0][1]) : \"\";",
  "    for (i = 0; i < k - 1; i++) d.push((p[i + 1][1] - p[i][1]) / (p[i + 1][0] - p[i][0]));",
  "    m[0] = d[0]; m[k - 1] = d[k - 2];",
  "    for (i = 1; i < k - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;",
  "    for (i = 0; i < k - 1; i++) {",
  "      if (d[i] === 0) { m[i] = 0; m[i + 1] = 0; continue; }",
  "      var a = m[i] / d[i], b = m[i + 1] / d[i], q = a * a + b * b;",
  "      if (q > 9) { var t = 3 / Math.sqrt(q); m[i] = t * a * d[i]; m[i + 1] = t * b * d[i]; }",
  "    }",
  "    var s = \"M\" + f1(p[0][0]) + \" \" + f1(p[0][1]);",
  "    for (i = 0; i < k - 1; i++) {",
  "      var dx = (p[i + 1][0] - p[i][0]) / 3;",
  "      s += \"C\" + f1(p[i][0] + dx) + \" \" + f1(p[i][1] + m[i] * dx) + \" \" + f1(p[i + 1][0] - dx) + \" \" + f1(p[i + 1][1] - m[i + 1] * dx) + \" \" + f1(p[i + 1][0]) + \" \" + f1(p[i + 1][1]);",
  "    }",
  "    return s;",
  "  }",
  "  function giornoLungo(g) { var d = new Date(g + \"T12:00:00\"); return isNaN(d) ? g : d.toLocaleDateString(\"it-IT\", { weekday: \"short\", day: \"numeric\", month: \"short\" }); }",
  "  // serie: [{ n: nome, v: [valori o null], c: colore, spesso, dash }]; opt: { area, anim, zero, fmt, asse, h }",
  "  function lineChart(serie, giorni, opt) {",
  "    opt = opt || {};",
  "    var W = 340, H = opt.h || 210, pl = 40, pr = 12, pt = 12, pb = 26, tutti = [], ng = giorni.length;",
  "    serie.forEach(function (s) { s.v.forEach(function (v) { if (v != null) tutti.push(v); }); });",
  "    if (tutti.length < 2 || ng < 2) return \"\";",
  "    var mn = Math.min.apply(null, tutti), mx = Math.max.apply(null, tutti);",
  "    if (opt.zero) mn = Math.min(0, mn);",
  "    if (mx === mn) { mx += 1; mn -= 1; }",
  "    var st = passo(mx - mn, 4); if (opt.intero) st = Math.max(1, Math.round(st)); mn = Math.floor(mn / st) * st; mx = Math.ceil(mx / st) * st; if (mx === mn) mx = mn + st;",
  "    function X(i) { return pl + (W - pl - pr) * (i / (ng - 1)); }",
  "    function Y(v) { return pt + (H - pt - pb) * (1 - (v - mn) / (mx - mn)); }",
  "    var id = \"c\" + (++chN), asse = opt.asse || function (x) { return st >= 1000 ? dec(x / 1000, st % 1000 ? 1 : 0).replace(\",0\", \"\") + \"k\" : n(x); }, o = '<div class=\"gbox\" data-ch=\"' + id + '\"><svg viewBox=\"0 0 ' + W + \" \" + H + '\" width=\"100%\" role=\"img\"><defs>';",
  "    serie.forEach(function (s, si) { o += '<linearGradient id=\"' + id + \"g\" + si + '\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"1\"><stop offset=\"0\" stop-color=\"' + (s.c || COL[si % COL.length]) + '\" stop-opacity=\".45\"/><stop offset=\"1\" stop-color=\"' + (s.c || COL[si % COL.length]) + '\" stop-opacity=\"0\"/></linearGradient>'; });",
  "    o += \"</defs>\";",
  "    for (var v = mn; v <= mx + st / 2; v += st) {",
  "      var y = Y(v);",
  "      o += '<line x1=\"' + pl + '\" x2=\"' + (W - pr) + '\" y1=\"' + f1(y) + '\" y2=\"' + f1(y) + '\" stroke=\"rgba(255,255,255,' + (v === mn ? \".28\" : \".1\") + ')\"' + (v === mn ? \"\" : ' stroke-dasharray=\"3 4\"') + \"/>\";",
  "      o += '<text x=\"' + (pl - 6) + '\" y=\"' + f1(y + 3.5) + '\" text-anchor=\"end\" font-size=\"10\" fill=\"var(--hint)\">' + asse(Math.round(v * 100) / 100) + \"</text>\";",
  "    }",
  "    var nx = Math.min(5, ng);",
  "    for (var j = 0; j < nx; j++) {",
  "      var ix = Math.round((j * (ng - 1)) / (nx - 1));",
  "      o += '<text x=\"' + f1(X(ix)) + '\" y=\"' + (H - 7) + '\" text-anchor=\"' + (j === 0 ? \"start\" : j === nx - 1 ? \"end\" : \"middle\") + '\" font-size=\"10\" fill=\"var(--hint)\">' + dmy(giorni[ix]) + \"</text>\";",
  "    }",
  "    serie.forEach(function (s, si) {",
  "      var c = s.c || COL[si % COL.length], seg = [], pezzi = [], last = null;",
  "      s.v.forEach(function (val, i) { if (val == null) { if (seg.length) pezzi.push(seg); seg = []; } else { seg.push([X(i), Y(val)]); last = [X(i), Y(val)]; } });",
  "      if (seg.length) pezzi.push(seg);",
  "      pezzi.forEach(function (p) {",
  "        var d = curva(p);",
  "        if (opt.area && p.length > 1) o += '<path class=\"ar' + (opt.anim ? \" anim\" : \"\") + '\" d=\"' + d + \"L\" + f1(p[p.length - 1][0]) + \" \" + (H - pb) + \"L\" + f1(p[0][0]) + \" \" + (H - pb) + 'Z\" fill=\"url(#' + id + \"g\" + si + ')\"/>';",
  "        if (s.dash) o += '<path d=\"' + d + '\" fill=\"none\" stroke=\"' + c + '\" stroke-opacity=\".75\" stroke-width=\"2\" stroke-dasharray=\"5 4\" stroke-linecap=\"round\"/>';",
  "        else o += '<path class=\"ln' + (opt.anim ? \" anim\" : \"\") + '\" pathLength=\"1\" d=\"' + d + '\" fill=\"none\" stroke=\"' + c + '\" stroke-width=\"' + (s.spesso ? 4 : 2.6) + '\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/>';",
  "      });",
  "      if (last && !s.dash) o += '<circle cx=\"' + f1(last[0]) + '\" cy=\"' + f1(last[1]) + '\" r=\"' + (s.spesso ? 5 : 4) + '\" fill=\"' + c + '\" stroke=\"#0b1226\" stroke-width=\"2\"/>';",
  "    });",
  "    o += '<g class=\"cross\" style=\"display:none\"><line y1=\"' + pt + '\" y2=\"' + (H - pb) + '\" stroke=\"#fff\" stroke-opacity=\".6\" stroke-dasharray=\"3 3\"/>';",
  "    serie.forEach(function (s, si) { o += '<circle r=\"5\" fill=\"' + (s.c || COL[si % COL.length]) + '\" stroke=\"#fff\" stroke-width=\"2\"/>'; });",
  "    o += '</g></svg><div class=\"gtip\"></div></div>';",
  "    CH[id] = { serie: serie, giorni: giorni, X: X, Y: Y, W: W, ng: ng, fmt: opt.fmt || n };",
  "    delete CH[\"c\" + (chN - 40)];",
  "    return o;",
  "  }",
  "  // barre: tocca una barra per il dettaglio; opt: { key, sel, anim, colore, colori, fmt, h }",
  "  function barChart(etichette, valori, opt) {",
  "    opt = opt || {};",
  "    var W = 340, H = opt.h || 210, pl = 6, pr = 6, pt = 26, pb = 24, nb = valori.length;",
  "    if (!nb) return \"\";",
  "    var mx = Math.max.apply(null, valori.concat([1])), gap = nb > 24 ? 2 : nb > 12 ? 4 : 8, bw = (W - pl - pr - gap * (nb - 1)) / nb;",
  "    var sel = opt.sel, id = \"b\" + (++chN), fmt = opt.fmt || kf, piedi = H - pb, r = Math.min(6, bw / 2);",
  "    var media = valori.reduce(function (a, b) { return a + b; }, 0) / nb, passoEt = nb <= 12 ? 1 : Math.ceil(nb / 7), tocchi = \"\";",
  "    var o = '<div class=\"gbox\"><svg viewBox=\"0 0 ' + W + \" \" + H + '\" width=\"100%\" role=\"img\"><defs><linearGradient id=\"' + id + 'h\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"1\"><stop offset=\"0\" stop-color=\"#fff\" stop-opacity=\".5\"/><stop offset=\".45\" stop-color=\"#fff\" stop-opacity=\".08\"/><stop offset=\"1\" stop-color=\"#000\" stop-opacity=\".18\"/></linearGradient></defs>';",
  "    o += '<line x1=\"' + pl + '\" x2=\"' + (W - pr) + '\" y1=\"' + piedi + '\" y2=\"' + piedi + '\" stroke=\"rgba(255,255,255,.28)\"/>';",
  "    valori.forEach(function (v, i) {",
  "      var hh = v > 0 ? Math.max(3, (piedi - pt) * (v / mx)) : 2, x = pl + i * (bw + gap), y = piedi - hh, c = (opt.colori && opt.colori[i]) || opt.colore || \"#ffd23f\";",
  "      o += '<g class=\"br' + (opt.anim ? \" anim\" : \"\") + '\" style=\"animation-delay:' + Math.min(i * 30, 600) + \"ms\" + (sel != null && sel !== i ? \";opacity:.4\" : \"\") + '\">';",
  "      o += '<rect x=\"' + f1(x) + '\" y=\"' + f1(y) + '\" width=\"' + f1(bw) + '\" height=\"' + f1(hh) + '\" rx=\"' + f1(r) + '\" fill=\"' + c + '\" stroke=\"' + (sel === i ? \"#fff\" : \"rgba(0,0,0,.5)\") + '\" stroke-width=\"' + (sel === i ? 2.5 : 1) + '\"/>';",
  "      o += '<rect x=\"' + f1(x) + '\" y=\"' + f1(y) + '\" width=\"' + f1(bw) + '\" height=\"' + f1(hh) + '\" rx=\"' + f1(r) + '\" fill=\"url(#' + id + 'h)\"/></g>';",
  "      if (nb <= 12 || sel === i || (sel == null && v === mx)) o += '<text class=\"gv\" x=\"' + f1(x + bw / 2) + '\" y=\"' + f1(y - 6) + '\" text-anchor=\"middle\" font-size=\"' + (nb > 9 ? 10.5 : 12) + '\" fill=\"#fff\">' + fmt(v) + \"</text>\";",
  "      if (i % passoEt === 0 || i === nb - 1) o += '<text x=\"' + f1(x + bw / 2) + '\" y=\"' + (H - 7) + '\" text-anchor=\"middle\" font-size=\"10\" fill=\"' + (sel === i ? \"var(--gold)\" : \"var(--hint)\") + '\">' + e(etichette[i]) + \"</text>\";",
  "      tocchi += '<rect data-bi=\"' + i + '\" data-bk=\"' + (opt.key || \"\") + '\" x=\"' + f1(x - gap / 2) + '\" y=\"0\" width=\"' + f1(bw + gap) + '\" height=\"' + H + '\" fill=\"transparent\" style=\"cursor:pointer\"/>';",
  "    });",
  "    if (nb > 1) {",
  "      var ym = piedi - (piedi - pt) * (media / mx);",
  "      o += '<line x1=\"' + pl + '\" x2=\"' + (W - pr) + '\" y1=\"' + f1(ym) + '\" y2=\"' + f1(ym) + '\" stroke=\"#fff\" stroke-opacity=\".55\" stroke-dasharray=\"5 4\"/>';",
  "    }",
  "    return o + tocchi + \"</svg>\" + (nb > 1 ? '<div class=\"gmed\">┄ media ' + fmt(Math.round(media * 100) / 100) + \"</div>\" : \"\") + \"</div>\";",
  "  }",
  "  function legenda(serie) {",
  "    return '<div class=\"leg\">' + serie.map(function (s, i) {",
  "      var c = s.c || COL[i % COL.length], sw = s.dash ? \"background:repeating-linear-gradient(90deg,\" + c + \" 0 3px,transparent 3px 5px)\" : \"background:\" + c;",
  "      return '<button class=\"lg' + (S.gNasc[s.n] ? \" off\" : \"\") + '\" data-gleg=\"' + e(s.n) + '\"><i style=\"display:inline-block;width:10px;height:10px;border-radius:3px;margin-right:6px;' + sw + '\"></i>' + e(s.n) + \"</button>\";",
  "    }).join(\"\") + \"</div>\";",
  "  }",
  "  // linea verticale e riquadro con i valori del giorno toccato",
  "  function nascondiCroci() {",
  "    document.querySelectorAll(\".gbox .gtip\").forEach(function (t) { t.style.display = \"none\"; });",
  "    document.querySelectorAll(\".gbox .cross\").forEach(function (g) { g.style.display = \"none\"; });",
  "  }",
  "  function croce(ev) {",
  "    var box = ev.target.closest && ev.target.closest(\"[data-ch]\"), c = box && CH[box.getAttribute(\"data-ch\")];",
  "    if (!c) return;",
  "    var svg = box.querySelector(\"svg\"), r = svg.getBoundingClientRect(), x = ((ev.clientX - r.left) * c.W) / r.width;",
  "    var i = Math.max(0, Math.min(c.ng - 1, Math.round((x - c.X(0)) / (c.X(1) - c.X(0))))), xx = c.X(i), g = box.querySelector(\".cross\"), righe = [];",
  "    g.style.display = \"\";",
  "    var ln = g.querySelector(\"line\"); ln.setAttribute(\"x1\", xx); ln.setAttribute(\"x2\", xx);",
  "    g.querySelectorAll(\"circle\").forEach(function (ci, si) {",
  "      var v = c.serie[si].v[i];",
  "      if (v == null) { ci.style.display = \"none\"; return; }",
  "      ci.style.display = \"\"; ci.setAttribute(\"cx\", xx); ci.setAttribute(\"cy\", c.Y(v)); righe.push([v, si]);",
  "    });",
  "    righe.sort(function (a, b) { return b[0] - a[0]; });",
  "    var tip = box.querySelector(\".gtip\");",
  "    tip.innerHTML = \"<b>\" + e(giornoLungo(c.giorni[i])) + \"</b>\" + righe.slice(0, 9).map(function (q) { var s = c.serie[q[1]]; return '<div><i style=\"background:' + (s.c || COL[q[1] % COL.length]) + '\"></i>' + e(s.n) + \"<span>\" + c.fmt(q[0]) + \"</span></div>\"; }).join(\"\");",
  "    tip.style.display = \"block\";",
  "    var px = (xx / c.W) * r.width, tw = tip.offsetWidth;",
  "    tip.style.left = (px < r.width / 2 ? Math.min(px + 14, r.width - tw) : Math.max(0, px - tw - 14)) + \"px\";",
  "  }",
  "  document.addEventListener(\"pointerdown\", function (ev) { if (ev.target.closest && ev.target.closest(\"[data-ch]\")) croce(ev); else nascondiCroci(); });",
  "  document.addEventListener(\"pointermove\", function (ev) { if ((ev.pointerType === \"mouse\" || ev.buttons) && ev.target.closest && ev.target.closest(\"[data-ch]\")) croce(ev); });",
  "  function ring(perc) {",
  "    var R = 46, C = 2 * Math.PI * R;",
  "    return '<svg viewBox=\"0 0 120 120\" width=\"112\" height=\"112\"><circle cx=\"60\" cy=\"60\" r=\"' + R + '\" fill=\"none\" stroke=\"var(--line)\" stroke-width=\"11\"/>' +",
  "      '<circle cx=\"60\" cy=\"60\" r=\"' + R + '\" fill=\"none\" stroke=\"var(--gold)\" stroke-width=\"11\" stroke-linecap=\"round\" stroke-dasharray=\"' + ((perc / 100) * C).toFixed(1) + \" \" + C.toFixed(1) + '\" transform=\"rotate(-90 60 60)\"/>' +",
  "      '<text x=\"60\" y=\"66\" text-anchor=\"middle\" font-size=\"24\" font-weight=\"800\" fill=\"var(--tx)\">' + Math.round(perc) + '%</text></svg>';",
  "  }",
  "",
  "  /* ---------- scheda Clan ---------- */",
  "  var ORD = [[\"punteggio\", \"🏅 Punteggio\"], [\"trofei\", \"🏆 Trofei\"], [\"don\", \"🎁 Donazioni\"], [\"bottino\", \"🏰 Capitale\"]];",
  "  function medaglia(i) { return i < 3 ? [\"🥇\", \"🥈\", \"🥉\"][i] : i + 1; }",
  "  function viewClan() {",
  "    var h = S.home, c = h.clan, o = \"\";",
  "    o += '<div class=\"hero\"><div class=\"ctesta\">' + (c.stemma ? '<img class=\"cbadge\" src=\"' + e(c.stemma) + '\" alt=\"\" onerror=\"this.remove()\">' : \"\") + '<div class=\"mid\"><div class=\"hname\">' + e(c.nome) + '</div><div class=\"hsub\">' + e(c.tag) + \" · Livello \" + c.livello + (c.lega ? \" · \" + e(c.lega) : \"\") + \"</div></div></div>\";",
  "    if (c.etichette && c.etichette.length)",
  "      o += '<div class=\"etich\">' + c.etichette.map(function (x) { return '<span class=\"eti\">' + (x.icona ? '<img src=\"' + e(x.icona) + '\" alt=\"\" onerror=\"this.remove()\">' : \"\") + e(x.nome) + \"</span>\"; }).join(\"\") + \"</div>\";",
  "    o += '<div class=\"grid\"><div class=\"stat\"><b>' + c.membri + '/50</b><span>Membri</span></div><div class=\"stat\"><b>' + n(c.punti) + '</b><span>Trofei clan</span></div>';",
  "    o += '<div class=\"stat\"><b>' + n(c.guerreVinte) + '</b><span>Guerre vinte</span></div><div class=\"stat\"><b>' + c.serie + '</b><span>Serie di vittorie</span></div></div></div>';",
  "    if (h.capitale) {",
  "      var k = h.capitale;",
  "      o += '<div class=\"card\"><div class=\"muted\" style=\"font-size:12px;letter-spacing:.1em;text-transform:uppercase\">🏰 Incursioni della Capitale ' + (k.attivo ? \"· in corso\" : \"· ultime\") + \"</div>\";",
  "      o += '<div style=\"font-size:26px;font-weight:800;margin:4px 0\">' + n(k.totale) + ' <span class=\"muted\" style=\"font-size:14px;font-weight:600\">oro saccheggiato</span></div>';",
  "      o += '<div class=\"muted\">' + n(k.attacchi) + \" attacchi · \" + k.partecipanti + \" partecipanti\" + (k.attivo ? \" · finiscono tra \" + dur(k.fine - Date.now()) : \"\") + \"</div></div>\";",
  "    }",
  "    o += '<div class=\"card\" style=\"display:flex;justify-content:space-between;align-items:center;gap:10px\"><div class=\"mid\"><div class=\"nm\">📒 Movimenti del clan</div><div class=\"sub\" style=\"white-space:normal\">Chi è entrato, uscito o rientrato, di sempre</div></div><button class=\"mini\" data-mov=\"1\">Apri</button></div>';",
  "    o += '<div class=\"chips\">' + ORD.map(function (x) { return '<button class=\"chip' + (S.ord === x[0] ? \" on\" : \"\") + '\" data-o=\"' + x[0] + '\">' + x[1] + \"</button>\"; }).join(\"\") + \"</div>\";",
  "    var l = h.membri.slice().sort(function (a, b) { return b[S.ord] - a[S.ord] || b.punteggio - a.punteggio; });",
  "    var mx = Math.max.apply(null, l.map(function (m) { return m[S.ord]; }).concat([1]));",
  "    l.forEach(function (m, i) {",
  "      var ruolo = RUOLI[m.ruolo] ? '<span class=\"pill l\">' + RUOLI[m.ruolo] + \"</span>\" : \"\";",
  "      var sub = \"M\" + m.th + \" · \";",
  "      if (S.ord === \"punteggio\") sub += \"⚔️ \" + (m.gd ? m.gf + \"/\" + m.gd : \"–\") + \" · 🏰 \" + (m.cd ? m.cf + \"/\" + m.cd : \"–\") + \" · 🎁 \" + n(m.don);",
  "      else if (S.ord === \"trofei\") sub += \"🎁 \" + n(m.don) + \" donate\";",
  "      else if (S.ord === \"don\") sub += \"ricevute \" + n(m.ric);",
  "      else sub += m.att + \"/\" + m.lim + \" attacchi\";",
  "      o += '<div class=\"row\" data-tag=\"' + e(m.tag) + '\"><div class=\"rk' + (i < 3 ? \" m\" : \"\") + '\">' + medaglia(i) + '</div><div class=\"mid\"><div class=\"nm\">' + e(m.nome) + ruolo + '</div><div class=\"sub\">' + sub + '</div>' + (ingresso(m) ? '<div class=\"sub\" style=\"white-space:normal\">' + ingresso(m) + \"</div>\" : \"\") + '</div><div class=\"val\"><b>' + n(m[S.ord]) + '</b><div class=\"bar\"><i style=\"width:' + Math.max(4, Math.round((m[S.ord] / mx) * 100)) + '%\"></i></div></div></div>';",
  "    });",
  "    if (S.ord === \"punteggio\")",
  "      o += '<div class=\"muted center\" style=\"font-size:12px;margin:14px 0\">Punteggio: 40% attacchi in guerra, 35% Capitale, 25% donazioni. ' + (h.haKv ? \"Guerre contate: \" + h.guerreContate + \".\" : \"Senza lo spazio KV STORICO conto solo l'ultima guerra.\") + \"</div>\";",
  "    view.innerHTML = o;",
  "  }",
  "",
  "",
  "  /* ---------- Previsione della vittoria ----------",
  "     Per ogni attacco rimasto il telefono stima la probabilità di fare 0, 1, 2 o 3 stelle in base a:",
  "     - la differenza di Municipio tra chi attacca e la base (da -2 a +2);",
  "     - quanto quel membro ha fatto meglio o peggio del previsto nelle guerre salvate (modello del bot);",
  "     - per gli avversari, come stanno attaccando in questa guerra.",
  "     Poi gioca migliaia di finali a caso: ogni attaccante sceglie la base dove può guadagnare più stelle.",
  "     La probabilità di vittoria è la parte di finali vinti. */",
  "  var PRIOR = { \"-2\": [0.12, 0.4, 0.42, 0.06], \"-1\": [0.05, 0.2, 0.55, 0.2], \"0\": [0.02, 0.08, 0.4, 0.5], \"1\": [0.01, 0.03, 0.18, 0.78], \"2\": [0.01, 0.02, 0.1, 0.87] };",
  "  var DELTE = [\"-2\", \"-1\", \"0\", \"1\", \"2\"];",
  "  function cl(x, a, b) { return Math.max(a, Math.min(b, x)); }",
  "  function kd(a, b) { return String(cl(a - b, -2, 2)); }",
  "  function attesa(p) { return p[1] + 2 * p[2] + 3 * p[3]; }",
  "  function varianza(p) { var m = attesa(p); return p[0] * m * m + p[1] * (1 - m) * (1 - m) + p[2] * (2 - m) * (2 - m) + p[3] * (3 - m) * (3 - m); }",
  "  function inclina(p, t) { if (!t) return p; var q = p.map(function (x, i) { return x * Math.exp(t * i); }), s = q[0] + q[1] + q[2] + q[3]; return q.map(function (x) { return x / s; }); }",
  "  // distribuzione di partenza per ogni differenza di Municipio: valori tipici, corretti con gli attacchi veri salvati",
  "  function distrBase(pool) {",
  "    var o = {};",
  "    DELTE.forEach(function (k) {",
  "      var c = (pool && pool[k]) || [0, 0, 0, 0], n = c[0] + c[1] + c[2] + c[3], w = 12;",
  "      o[k] = PRIOR[k].map(function (p, i) { return (p * w + c[i]) / (w + n); });",
  "    });",
  "    return o;",
  "  }",
  "  function sommaPool(mod) {",
  "    var pool = {};",
  "    Object.keys(mod.m || {}).forEach(function (t) { var b = mod.m[t].b || {}; Object.keys(b).forEach(function (k) { var x = pool[k] || (pool[k] = [0, 0, 0, 0]); b[k].forEach(function (c, i) { x[i] += c; }); }); });",
  "    return pool;",
  "  }",
  "  // bravura: quanto un attaccante fa meglio (>0) o peggio (<0) del previsto; con pochi dati resta vicina a 0",
  "  function bravura(G, b, live, uso, K) {",
  "    var r = 0, v = K, conB = 0;",
  "    if (b) Object.keys(b).forEach(function (k) { var p = G[k]; if (!p) return; b[k].forEach(function (c, i) { r += c * (i - attesa(p)); v += c * varianza(p); conB += c; }); });",
  "    if (!conB && uso && uso[0]) { var p0 = G[\"0\"]; r += uso[2] - uso[0] * attesa(p0); v += uso[0] * varianza(p0); }",
  "    (live || []).forEach(function (a) { var p = G[a[0]]; r += a[1] - attesa(p); v += varianza(p); });",
  "    return cl(r / v, -1.5, 1.5);",
  "  }",
  "  // situazione dopo i primi k attacchi",
  "  function statoReplay(d, k) {",
  "    var iN = {}, iL = {}, nN = d.basiNoi.length, nL = d.basiLoro.length;",
  "    d.basiNoi.forEach(function (b, i) { iN[b.p] = i; });",
  "    d.basiLoro.forEach(function (b, i) { iL[b.p] = i; });",
  "    var st = { iN: iN, iL: iL, sN: new Int8Array(nL), dN: new Float32Array(nL), sL: new Int8Array(nN), dL: new Float32Array(nN), usN: new Int8Array(nN), usL: new Int8Array(nL), liveN: {}, liveL: [], nuove: 0 };",
  "    for (var j = 0; j < k && j < d.att.length; j++) {",
  "      var a = d.att[j], noi = a[1] === 0, ia = noi ? iN[a[2]] : iL[a[2]], id = noi ? iL[a[3]] : iN[a[3]];",
  "      if (ia == null || id == null) continue;",
  "      var S_ = noi ? st.sN : st.sL, D = noi ? st.dN : st.dL, prima = S_[id];",
  "      st.nuove = Math.max(0, a[4] - prima);",
  "      if (a[4] > S_[id]) S_[id] = a[4];",
  "      if (a[5] > D[id]) D[id] = a[5];",
  "      if (noi) {",
  "        st.usN[ia]++;",
  "        var tg_ = d.basiNoi[ia].t;",
  "        (st.liveN[tg_] = st.liveN[tg_] || []).push([kd(d.basiNoi[ia].th, d.basiLoro[id].th), a[4]]);",
  "      } else {",
  "        st.usL[ia]++;",
  "        st.liveL.push([kd(d.basiLoro[ia].th, d.basiNoi[id].th), a[4]]);",
  "      }",
  "    }",
  "    st.stN = 0; st.stL = 0; st.pcN = 0; st.pcL = 0;",
  "    for (j = 0; j < nL; j++) { st.stN += st.sN[j]; st.pcN += st.dN[j]; }",
  "    for (j = 0; j < nN; j++) { st.stL += st.sL[j]; st.pcL += st.dL[j]; }",
  "    st.pcN = nL ? st.pcN / nL : 0; st.pcL = nN ? st.pcL / nN : 0;",
  "    return st;",
  "  }",
  "  // per ogni attacco rimasto: probabilità cumulate e stelle guadagnabili su ogni base (secondo le stelle già prese)",
  "  function tabelle(att, thDif) {",
  "    return att.map(function (a) {",
  "      var nd = thDif.length, gain = new Float32Array(nd * 4), cum = new Float32Array(nd * 4), cache = {};",
  "      for (var d = 0; d < nd; d++) {",
  "        var kk = kd(a.th, thDif[d]), p = cache[kk] || (cache[kk] = inclina(a.G[kk], a.t)), c = 0, i;",
  "        for (i = 0; i < 4; i++) { c += p[i]; cum[d * 4 + i] = c; }",
  "        for (var b = 0; b < 4; b++) { var g = 0; for (i = b + 1; i < 4; i++) g += p[i] * (i - b); gain[d * 4 + b] = g - Math.abs(a.i - d) * 0.0004; }",
  "      }",
  "      return { u: a.u, gain: gain, cum: cum };",
  "    });",
  "  }",
  "  function simula(st, tabN, tabL, M, tuttiNoi) {",
  "    var nL = st.sN.length, nN = st.sL.length, vinte = 0, totN = 0, totL = 0, i, j, d;",
  "    var coda = tabN.map(function (x) { return [0, x]; }).concat(tabL.map(function (x) { return [1, x]; }));",
  "    var sN = new Int8Array(nL), dN = new Float32Array(nL), sL = new Int8Array(nN), dL = new Float32Array(nN);",
  "    for (var m = 0; m < M; m++) {",
  "      sN.set(st.sN); dN.set(st.dN); sL.set(st.sL); dL.set(st.dL);",
  "      for (i = coda.length - 1; i > 0; i--) { j = (Math.random() * (i + 1)) | 0; var t = coda[i]; coda[i] = coda[j]; coda[j] = t; }",
  "      for (i = 0; i < coda.length; i++) {",
  "        var noi = coda[i][0] === 0, a = coda[i][1];",
  "        if (Math.random() >= (noi && tuttiNoi ? 1 : a.u)) continue;",
  "        var S_ = noi ? sN : sL, D = noi ? dN : dL, nd = S_.length, best = 0.002, bd = -1;",
  "        for (d = 0; d < nd; d++) { var g = a.gain[d * 4 + S_[d]]; if (g > best) { best = g; bd = d; } }",
  "        if (bd < 0) continue;",
  "        var r = Math.random(), k = 0, o = bd * 4;",
  "        while (k < 3 && r > a.cum[o + k]) k++;",
  "        var pc = k === 3 ? 100 : k === 2 ? 50 + Math.random() * 49 : k === 1 ? 30 + Math.random() * 55 : Math.random() * 49;",
  "        if (k > S_[bd]) S_[bd] = k;",
  "        if (pc > D[bd]) D[bd] = pc;",
  "      }",
  "      var a1 = 0, a2 = 0, p1 = 0, p2 = 0;",
  "      for (d = 0; d < nL; d++) { a1 += sN[d]; p1 += dN[d]; }",
  "      for (d = 0; d < nN; d++) { a2 += sL[d]; p2 += dL[d]; }",
  "      if (a1 > a2 || (a1 === a2 && p1 / (nL || 1) > p2 / (nN || 1) + 1e-6)) vinte++;",
  "      else if (a1 === a2 && Math.abs(p1 / (nL || 1) - p2 / (nN || 1)) <= 1e-6) vinte += 0.5;",
  "      totN += a1; totL += a2;",
  "    }",
  "    return { p: vinte / M, eN: totN / M, eL: totL / M };",
  "  }",
  "  // probabilità di vittoria dopo i primi k attacchi; opz: { M: simulazioni, tempo: tiene conto del tempo rimasto, tutti: se attaccano tutti i nostri }",
  "  function prevedi(d, mod, k, opz) {",
  "    opz = opz || {};",
  "    var st = statoReplay(d, k), N = d.att.length, finita = d.stato === \"warEnded\" && k >= N;",
  "    var GN = distrBase(sommaPool(mod)), GL = distrBase(mod.avv), live = d.stato !== \"warEnded\";",
  "    var tempo = 1;",
  "    if (opz.tempo && d.stato === \"inWar\") tempo = cl(((d.fine - Date.now()) / Math.max(1, d.fine - d.inizio)) * 3, 0, 1);",
  "    var attN = [], attL = [];",
  "    if (!finita) {",
  "      d.basiNoi.forEach(function (b, i) {",
  "        var u = (mod.uso || {})[b.t], uso = u && u[1] ? (u[0] + 2.7) / (u[1] + 3) : 0.9, t = bravura(GN, mod.m[b.t] && mod.m[b.t].b, live ? st.liveN[b.t] : null, u, 3);",
  "        for (var r = d.per - st.usN[i]; r > 0; r--) attN.push({ th: b.th, t: t, i: i, G: GN, u: cl(uso, 0.3, 1) * tempo });",
  "      });",
  "      var tL = bravura(GL, null, st.liveL, null, 8);",
  "      d.basiLoro.forEach(function (b, i) { for (var r = d.per - st.usL[i]; r > 0; r--) attL.push({ th: b.th, t: tL, i: i, G: GL, u: 0.88 * tempo }); });",
  "    }",
  "    var thL = d.basiLoro.map(function (b) { return b.th; }), thN = d.basiNoi.map(function (b) { return b.th; });",
  "    var res = simula(st, tabelle(attN, thL), tabelle(attL, thN), finita ? 1 : opz.M || 400, opz.tutti);",
  "    res.st = st; res.restanoN = attN.length; res.restanoL = attL.length;",
  "    return res;",
  "  }",
  "  function caricaModello() {",
  "    if (S.mod && Date.now() - S.mod.t < 300000) return Promise.resolve(S.mod.d);",
  "    return api(\"/api/modello\").then(function (m) { S.mod = { t: Date.now(), d: m }; return m; }).catch(function () { return { m: {}, avv: {}, uso: {} }; });",
  "  }",
  "  function caricaReplayVivo() {",
  "    if (S.rep && Date.now() - S.rep.t < 120000) return Promise.resolve(S.rep.d);",
  "    return api(\"/api/replay\").then(function (d) { S.rep = { t: Date.now(), d: d }; return d; });",
  "  }",
  "  function pct(p) { return Math.round(p * 100) + \"%\"; }",
  "  function coloreP(p) { return p >= 0.6 ? \"var(--ok)\" : p <= 0.4 ? \"var(--bad)\" : \"var(--gold)\"; }",
  "  // riquadro nella scheda Guerra: probabilità adesso, stelle previste e cosa succede se attaccano tutti",
  "  function riquadroPrev() {",
  "    var x = S.prevFin;",
  "    if (!x) return '<div class=\"prob\" id=\"probWar\"><div class=\"ps\">🔮 Calcolo la probabilità di vittoria…</div></div>';",
  "    if (x.errore) return \"\";",
  "    var o = '<div class=\"prob\" id=\"probWar\"><div class=\"pt\"><span class=\"pl\">🎯 Probabilità di vittoria</span><span class=\"pv\" style=\"color:' + coloreP(x.p) + '\">' + pct(x.p) + \"</span></div>\";",
  "    o += '<div class=\"pb\"><i style=\"width:' + Math.round(x.p * 100) + '%;background:linear-gradient(180deg,#a6ef72,#4fb02a)\"></i><i style=\"flex:1;background:linear-gradient(180deg,#ff9384,#d63a2f)\"></i></div>';",
  "    o += '<div class=\"ps\">⭐ Stelle previste: <b>' + Math.round(x.eN) + \" – \" + Math.round(x.eL) + \"</b>\";",
  "    if (x.restanoN && x.pTutti != null && x.pTutti - x.p >= 0.01) o += \"<br>💪 Se attaccano tutti i nostri: <b style=\\\"color:var(--ok)\\\">\" + pct(x.pTutti) + \"</b>\";",
  "    return o + \"</div></div>\";",
  "  }",
  "  function calcolaPrevFin() {",
  "    var g = S.home && S.home.guerra;",
  "    if (!g || g.stato === \"warEnded\") return;",
  "    if (S.prevFin && S.prevFin.id === g.id && Date.now() - S.prevFin.t < 120000) return;",
  "    if (S.prevCalc) return;",
  "    S.prevCalc = true;",
  "    Promise.all([caricaReplayVivo(), caricaModello()]).then(function (r) {",
  "      var d = r[0], mod = r[1];",
  "      S.prevCalc = false;",
  "      if (!d || d.nessuna || !d.basiLoro || !d.basiLoro.length) { S.prevFin = { errore: true, id: g.id, t: Date.now() }; return; }",
  "      setTimeout(function () {",
  "        var a = prevedi(d, mod, d.att.length, { M: 2000, tempo: true }), b = a.restanoN ? prevedi(d, mod, d.att.length, { M: 1200, tempo: true, tutti: true }) : null;",
  "        S.prevFin = { id: g.id, t: Date.now(), p: a.p, eN: a.eN, eL: a.eL, restanoN: a.restanoN, pTutti: b ? b.p : null };",
  "        var el = document.getElementById(\"probWar\");",
  "        if (el && S.tab === \"guerra\") el.outerHTML = riquadroPrev();",
  "      }, 30);",
  "    }).catch(function () { S.prevCalc = false; S.prevFin = { errore: true, id: g.id, t: Date.now() }; var el = document.getElementById(\"probWar\"); if (el) el.remove(); });",
  "  }",
  "",
  "  /* ---------- Replay animato della guerra ---------- */",
  "  var RP = null;",
  "  var RPV = [1, 2, 4];",
  "  function fermaReplay() { if (RP) { clearTimeout(RP.timer); RP.timer = null; RP.calc = null; } RP = null; }",
  "  function corto(s, k) { s = String(s); return s.length > k ? s.slice(0, k - 1) + \"…\" : s; }",
  "  function colTh(th) { var c = { 18: \"#ff5fa2\", 17: \"#a66bff\", 16: \"#ff8a3d\", 15: \"#4f7dff\", 14: \"#2fbf9b\", 13: \"#3fb3e8\", 12: \"#8b95b8\", 11: \"#d9a441\" }; return c[th] || \"#6b7aa8\"; }",
  "  function stelleTxt(s) { return \"★★★\".slice(0, s) + \"☆☆☆\".slice(0, 3 - s); }",
  "  function mmss(s) { return s ? Math.floor(s / 60) + \":\" + (\"0\" + (s % 60)).slice(-2) : \"\"; }",
  "  var RPY0 = 44, RPH = 44, RPXL = 92, RPXR = 248;",
  "  function mappaReplay(d) {",
  "    var n = Math.max(d.basiNoi.length, d.basiLoro.length), H = RPY0 + n * RPH;",
  "    var o = '<svg class=\"rpmap\" id=\"rpmap\" viewBox=\"0 0 340 ' + H + '\" width=\"100%\"><defs>' +",
  "      '<marker id=\"rpmN\" viewBox=\"0 0 10 10\" refX=\"8\" refY=\"5\" markerWidth=\"5\" markerHeight=\"5\" orient=\"auto-start-reverse\"><path d=\"M0 0L10 5L0 10z\" fill=\"#ffd23f\"/></marker>' +",
  "      '<marker id=\"rpmL\" viewBox=\"0 0 10 10\" refX=\"8\" refY=\"5\" markerWidth=\"5\" markerHeight=\"5\" orient=\"auto-start-reverse\"><path d=\"M0 0L10 5L0 10z\" fill=\"#ff6352\"/></marker></defs>';",
  "    o += '<text x=\"' + RPXL + '\" y=\"16\" text-anchor=\"middle\" class=\"rpcol\">🛡️ ' + e(corto(d.noi.nome, 14)) + '</text><text x=\"' + RPXR + '\" y=\"16\" text-anchor=\"middle\" class=\"rpcol\">⚔️ ' + e(corto(d.loro.nome, 14)) + \"</text>\";",
  "    o += '<g id=\"rpfr\"></g>';",
  "    function nodo(b, i, lato) {",
  "      var x = lato === 0 ? RPXL : RPXR, y = RPY0 + i * RPH, tx = lato === 0 ? x - 21 : x + 21, an = lato === 0 ? \"end\" : \"start\";",
  "      return '<g class=\"rpb\" id=\"rb' + lato + \"_\" + b.p + '\"><circle class=\"rpc\" cx=\"' + x + '\" cy=\"' + y + '\" r=\"15\" fill=\"' + colTh(b.th) + '\"/><text x=\"' + x + '\" y=\"' + (y + 5) + '\" text-anchor=\"middle\" class=\"rpth\">' + b.th + \"</text>\" +",
  "        '<text x=\"' + tx + '\" y=\"' + (y - 2) + '\" text-anchor=\"' + an + '\" class=\"rpn\">' + b.p + \". \" + e(corto(b.n, 10)) + '</text><text x=\"' + tx + '\" y=\"' + (y + 12) + '\" text-anchor=\"' + an + '\" class=\"rps\" id=\"rs' + lato + \"_\" + b.p + '\"></text></g>';",
  "    }",
  "    d.basiNoi.forEach(function (b, i) { o += nodo(b, i, 0); });",
  "    d.basiLoro.forEach(function (b, i) { o += nodo(b, i, 1); });",
  "    return o + \"</svg>\";",
  "  }",
  "  function freccia(d, st, a, anima, dur, ultima) {",
  "    var noi = a[1] === 0, ia = noi ? st.iN[a[2]] : st.iL[a[2]], id = noi ? st.iL[a[3]] : st.iN[a[3]];",
  "    if (ia == null || id == null) return \"\";",
  "    var x1 = noi ? RPXL + 16 : RPXR - 16, x2 = noi ? RPXR - 18 : RPXL + 18, y1 = RPY0 + ia * RPH, y2 = RPY0 + id * RPH;",
  "    var cx = (x1 + x2) / 2, cy = (y1 + y2) / 2 - 26 - Math.abs(y2 - y1) * 0.08, col = noi ? \"#ffd23f\" : \"#ff6352\";",
  "    var o = '<path class=\"rpfr' + (anima ? \" anim\" : \"\") + '\" pathLength=\"1\" style=\"--dur:' + dur + 's;opacity:' + (ultima ? 1 : 0.22) + '\" d=\"M' + x1 + \" \" + y1 + \"Q\" + f1(cx) + \" \" + f1(cy) + \" \" + x2 + \" \" + y2 + '\" stroke=\"' + col + '\" stroke-width=\"' + (ultima ? 3.5 : 2) + '\" marker-end=\"url(#' + (noi ? \"rpmN\" : \"rpmL\") + ')\"/>';",
  "    if (ultima && anima) {",
  "      var xd = noi ? RPXR : RPXL;",
  "      o += '<circle class=\"rponda\" cx=\"' + xd + '\" cy=\"' + y2 + '\" r=\"17\" style=\"animation-delay:' + dur + 's;opacity:0\"/>';",
  "      o += '<text class=\"rpbum\" x=\"' + xd + '\" y=\"' + (y2 - 22) + '\" text-anchor=\"middle\" style=\"--dur2:' + Math.max(0.8, dur * 2) + \"s;animation-delay:\" + dur + 's;opacity:0\">' + (a[4] ? \"★\".repeat(a[4]) : \"0★\") + \"</text>\";",
  "    }",
  "    return o;",
  "  }",
  "  function aggiornaReplay(anima) {",
  "    if (!RP) return;",
  "    var d = RP.d, k = RP.k, N = d.att.length, st = statoReplay(d, k), dur = 0.55 / RPV[RP.v];",
  "    var pn = document.getElementById(\"panel\");",
  "    // tabellone",
  "    var q = function (id) { return pn.querySelector(id); };",
  "    q(\"#rpsN\").innerHTML = \"<b>\" + st.stN + \"</b><span>\" + dec(st.pcN, 1) + \"%</span>\";",
  "    q(\"#rpsL\").innerHTML = \"<b>\" + st.stL + \"</b><span>\" + dec(st.pcL, 1) + \"%</span>\";",
  "    q(\"#rpmz\").innerHTML = \"Attacco<br>\" + k + \"/\" + N;",
  "    // basi",
  "    d.basiLoro.forEach(function (b, i) { var el = q(\"#rs1_\" + b.p), g = q(\"#rb1_\" + b.p); el.textContent = st.dN[i] ? stelleTxt(st.sN[i]) + \" \" + Math.round(st.dN[i]) + \"%\" : \"\"; g.classList.toggle(\"ko\", st.sN[i] === 3); g.classList.remove(\"att\", \"dif\"); });",
  "    d.basiNoi.forEach(function (b, i) { var el = q(\"#rs0_\" + b.p), g = q(\"#rb0_\" + b.p); el.textContent = st.dL[i] ? stelleTxt(st.sL[i]) + \" \" + Math.round(st.dL[i]) + \"%\" : \"\"; g.classList.toggle(\"ko\", st.sL[i] === 3); g.classList.remove(\"att\", \"dif\"); });",
  "    // frecce: l'ultimo attacco ben visibile, i due prima più leggeri",
  "    var fr = \"\";",
  "    for (var j = Math.max(0, k - 3); j < k; j++) fr += freccia(d, st, d.att[j], anima && j === k - 1, dur, j === k - 1);",
  "    q(\"#rpfr\").innerHTML = fr;",
  "    // scheda dell'attacco",
  "    var card = q(\"#rpcard\");",
  "    if (!k) {",
  "      card.className = \"rpcard\";",
  "      card.innerHTML = d.stato === \"preparation\" ? \"🛡️ La battaglia non è ancora iniziata: qui sotto trovi la previsione.\" : N ? \"▶️ Premi play per rivedere la guerra, attacco dopo attacco.\" : \"Nessun attacco ancora.\";",
  "    } else {",
  "      var a = d.att[k - 1], noi = a[1] === 0, A = noi ? d.basiNoi[st.iN[a[2]]] : d.basiLoro[st.iL[a[2]]], B = noi ? d.basiLoro[st.iL[a[3]]] : d.basiNoi[st.iN[a[3]]];",
  "      card.className = \"rpcard \" + (noi ? \"noi\" : \"loro\");",
  "      card.innerHTML = (noi ? \"⚔️ \" : \"🛡️ \") + \"<b>\" + e(A ? A.n : \"?\") + \"</b> (M\" + (A ? A.th : \"?\") + \") → <b>\" + (B ? B.p + \". \" + e(B.n) : \"?\") + \"</b> (M\" + (B ? B.th : \"?\") + \")<br>\" +",
  "        '<span style=\"color:var(--gold)\">' + stelleTxt(a[4]) + \"</span> \" + a[5] + \"%\" + (a[6] ? \" · ⏱ \" + mmss(a[6]) : \"\") + (st.nuove ? ' · <span class=\"nuove\">+' + st.nuove + (st.nuove === 1 ? \" stella nuova\" : \" stelle nuove\") + \"</span>\" : ' · <span class=\"muted\">nessuna stella nuova</span>');",
  "      var ga = q(\"#rb\" + a[1] + \"_\" + a[2]), gd = q(\"#rb\" + (1 - a[1]) + \"_\" + a[3]);",
  "      if (ga) ga.classList.add(\"att\");",
  "      if (gd) gd.classList.add(\"dif\");",
  "      if (RP.timer && gd) { // durante il play la mappa segue l'attacco",
  "        var r = gd.getBoundingClientRect(), pr = pn.getBoundingClientRect(), alto = q(\".rptop\").getBoundingClientRect().bottom, basso = q(\".rpctl\").getBoundingClientRect().top;",
  "        if (r.top < alto + 10 || r.bottom > basso - 10) pn.scrollTo({ top: pn.scrollTop + r.top - (alto + basso) / 2, behavior: \"smooth\" });",
  "      }",
  "    }",
  "    // barra del tempo e curva",
  "    var sl = q(\"#rpsl\"); sl.value = k; sl.style.setProperty(\"--p\", (N ? (k / N) * 100 : 0) + \"%\");",
  "    q(\"#rpplay\").textContent = RP.timer ? \"⏸\" : \"▶\";",
  "    q(\"#rpvel\").textContent = RPV[RP.v] + \"×\";",
  "    disegnaCurva();",
  "  }",
  "  function passoReplay() {",
  "    if (!RP) return;",
  "    if (RP.k >= RP.d.att.length) { clearTimeout(RP.timer); RP.timer = null; aggiornaReplay(false); return; }",
  "    RP.k++;",
  "    aggiornaReplay(true);",
  "    RP.timer = setTimeout(passoReplay, 1300 / RPV[RP.v]);",
  "  }",
  "  function playReplay() {",
  "    if (!RP) return;",
  "    if (RP.timer) { clearTimeout(RP.timer); RP.timer = null; aggiornaReplay(false); return; }",
  "    if (RP.k >= RP.d.att.length) RP.k = 0;",
  "    RP.timer = setTimeout(passoReplay, 150);",
  "    aggiornaReplay(false);",
  "  }",
  "  function vaiReplay(k) { if (!RP) return; clearTimeout(RP.timer); RP.timer = null; RP.k = cl(k, 0, RP.d.att.length); aggiornaReplay(false); }",
  "  // curva della probabilità di vittoria lungo la guerra (si tocca per saltare a quel momento)",
  "  function valoreCurva(k) {",
  "    var c = RP && RP.curva;",
  "    if (!c || !c.length) return null;",
  "    for (var i = 0; i < c.length; i++) {",
  "      if (c[i].k === k) return c[i];",
  "      if (c[i].k > k) { if (!i) return c[0]; var a = c[i - 1], b = c[i], f = (k - a.k) / (b.k - a.k); return { k: k, p: a.p + (b.p - a.p) * f, eN: a.eN + (b.eN - a.eN) * f, eL: a.eL + (b.eL - a.eL) * f }; }",
  "    }",
  "    return RP.curvaFinita ? c[c.length - 1] : null;",
  "  }",
  "  function disegnaCurva() {",
  "    var box = document.getElementById(\"rpcurva\");",
  "    if (!box || !RP) return;",
  "    var d = RP.d, N = Math.max(1, d.att.length), c = RP.curva || [], W = 340, H = 132, pl = 34, pr = 10, pt = 10, pb = 20;",
  "    var X = function (k) { return pl + ((W - pl - pr) * k) / N; }, Y = function (p) { return pt + (H - pt - pb) * (1 - p); };",
  "    var o = '<svg viewBox=\"0 0 ' + W + \" \" + H + '\" width=\"100%\" style=\"display:block;overflow:visible\"><defs><clipPath id=\"rpcs\"><rect x=\"0\" y=\"0\" width=\"' + W + '\" height=\"' + Y(0.5) + '\"/></clipPath><clipPath id=\"rpci\"><rect x=\"0\" y=\"' + Y(0.5) + '\" width=\"' + W + '\" height=\"' + H + '\"/></clipPath></defs>';",
  "    [0, 0.5, 1].forEach(function (p) { o += '<line x1=\"' + pl + '\" x2=\"' + (W - pr) + '\" y1=\"' + Y(p) + '\" y2=\"' + Y(p) + '\" stroke=\"rgba(255,255,255,' + (p === 0.5 ? \".45\" : \".12\") + ')\"' + (p === 0.5 ? ' stroke-dasharray=\"4 4\"' : \"\") + '/><text x=\"' + (pl - 6) + '\" y=\"' + (Y(p) + 3.5) + '\" text-anchor=\"end\" font-size=\"10\" fill=\"var(--hint)\">' + Math.round(p * 100) + \"%</text>\"; });",
  "    o += '<text x=\"' + pl + '\" y=\"' + (H - 5) + '\" font-size=\"10\" fill=\"var(--hint)\">inizio</text><text x=\"' + (W - pr) + '\" y=\"' + (H - 5) + '\" text-anchor=\"end\" font-size=\"10\" fill=\"var(--hint)\">attacco ' + d.att.length + \"</text>\";",
  "    if (c.length > 1) {",
  "      var lin = c.map(function (q, i) { return (i ? \"L\" : \"M\") + f1(X(q.k)) + \" \" + f1(Y(q.p)); }).join(\"\");",
  "      var area = lin + \"L\" + f1(X(c[c.length - 1].k)) + \" \" + f1(Y(0.5)) + \"L\" + f1(X(c[0].k)) + \" \" + f1(Y(0.5)) + \"Z\";",
  "      o += '<path d=\"' + area + '\" fill=\"rgba(127,224,90,.35)\" clip-path=\"url(#rpcs)\"/><path d=\"' + area + '\" fill=\"rgba(255,99,82,.35)\" clip-path=\"url(#rpci)\"/>';",
  "      o += '<path d=\"' + lin + '\" fill=\"none\" stroke=\"#fff\" stroke-width=\"2.2\" stroke-linejoin=\"round\"/>';",
  "    }",
  "    var v = valoreCurva(RP.k);",
  "    o += '<line x1=\"' + f1(X(RP.k)) + '\" x2=\"' + f1(X(RP.k)) + '\" y1=\"' + pt + '\" y2=\"' + (H - pb) + '\" stroke=\"#ffd23f\" stroke-width=\"2\"/>';",
  "    if (v) o += '<circle cx=\"' + f1(X(RP.k)) + '\" cy=\"' + f1(Y(v.p)) + '\" r=\"5.5\" fill=\"' + (v.p >= 0.5 ? \"#7fe05a\" : \"#ff6352\") + '\" stroke=\"#fff\" stroke-width=\"2\"/>';",
  "    o += '<rect id=\"rpseek\" x=\"' + pl + '\" y=\"0\" width=\"' + (W - pl - pr) + '\" height=\"' + H + '\" fill=\"transparent\" style=\"cursor:pointer\"/></svg>';",
  "    var tit = v ? '🎯 Vittoria: <b style=\"color:' + coloreP(v.p) + '\">' + pct(v.p) + \"</b>\" : \"🔮 Calcolo…\";",
  "    var sotto = v ? \"⭐ Stelle finali previste in quel momento: <b>\" + Math.round(v.eN) + \" – \" + Math.round(v.eL) + \"</b>\" : \"Il telefono sta simulando la guerra migliaia di volte\" + (RP.curva ? \" (\" + Math.round((RP.curva.length / RP.punti) * 100) + \"%)\" : \"\") + \"…\";",
  "    box.innerHTML = '<h3 class=\"gt\"><span>Probabilità di vittoria</span><span style=\"font-size:15px\">' + tit + \"</span></h3>\" + o + '<div class=\"muted\" style=\"font-size:12px;margin-top:4px\">' + sotto + \"<br>👆 Tocca la curva per saltare a quel momento.</div>\";",
  "  }",
  "  function calcolaCurva() {",
  "    var d = RP.d, mod = RP.mod, N = d.att.length, ps = Math.max(1, Math.ceil(N / 50)), punti = [], i = 0, tok = {};",
  "    for (var k = 0; k <= N; k += ps) punti.push(k);",
  "    if (punti[punti.length - 1] !== N) punti.push(N);",
  "    RP.calc = tok; RP.curva = []; RP.punti = punti.length; RP.curvaFinita = false;",
  "    function lotto() {",
  "      if (!RP || RP.calc !== tok) return;",
  "      var t0 = Date.now();",
  "      while (i < punti.length && Date.now() - t0 < 35) {",
  "        var r = prevedi(d, mod, punti[i], { M: i === punti.length - 1 && d.stato !== \"warEnded\" ? 1500 : d.size > 30 ? 160 : 300, tempo: i === punti.length - 1 });",
  "        RP.curva.push({ k: punti[i], p: r.p, eN: r.eN, eL: r.eL });",
  "        i++;",
  "      }",
  "      if (i >= punti.length) RP.curvaFinita = true;",
  "      if (i % 6 === 0 || RP.curvaFinita) disegnaCurva();",
  "      if (!RP.curvaFinita) setTimeout(lotto, 0);",
  "    }",
  "    setTimeout(lotto, 60);",
  "  }",
  "  function apriReplay(id) {",
  "    fermaReplay();",
  "    var pn = aprePannello();",
  "    pn.classList.add(\"full\");",
  "    pn.innerHTML = '<div class=\"grab\"></div><h2 style=\"font-size:20px;text-align:center\">🎬 Replay della guerra</h2><div class=\"sk\"></div><div class=\"sk\"></div><div class=\"sk\"></div>';",
  "    var mio = {};",
  "    RP = mio;",
  "    var dati = id === \"live\" ? caricaReplayVivo() : api(\"/api/replay?id=\" + encodeURIComponent(id));",
  "    Promise.all([dati, caricaModello()]).then(function (r) {",
  "      if (RP !== mio) return;",
  "      var d = r[0];",
  "      if (!d || d.nessuna || !d.basiNoi) { pn.innerHTML = '<div class=\"grab\"></div><div class=\"empty\">🕊️<br>Non c\\'è una guerra da rivedere.</div>'; return; }",
  "      RP = { d: d, mod: r[1], k: 0, v: 1, timer: null };",
  "      var data = d.fine ? dataLunga(d.fine) : \"\";",
  "      var tit = (d.tipo === \"cwl\" ? \"🎖️ CWL\" + (d.giornata ? \" · giornata \" + d.giornata : \"\") : \"⚔️ Guerra\") + \" contro \" + e(d.loro.nome);",
  "      var sotto = d.stato === \"inWar\" ? \"in corso · \" + d.size + \" contro \" + d.size : d.stato === \"preparation\" ? \"in preparazione · \" + d.size + \" contro \" + d.size : \"finita il \" + data + \" · \" + d.size + \" contro \" + d.size;",
  "      var lato = function (x, cls, idS) { return '<div class=\"lt ' + cls + '\">' + (x.stemma ? '<img src=\"' + e(x.stemma) + '\" alt=\"\" onerror=\"this.style.opacity=0\">' : '<span class=\"vuoto\">🛡️</span>') + '<div id=\"' + idS + '\"></div></div>'; };",
  "      var o = '<div class=\"rptop\"><div class=\"grab\" style=\"margin-bottom:8px\"></div><div class=\"rptit\">' + tit + \"<small>\" + sotto + \"</small></div>\";",
  "      o += '<div class=\"rpsc\">' + lato(d.noi, \"\", \"rpsN\") + '<div class=\"mz\" id=\"rpmz\"></div>' + lato(d.loro, \"r\", \"rpsL\") + \"</div>\";",
  "      o += '<div class=\"rpcard\" id=\"rpcard\"></div></div>';",
  "      o += '<div class=\"card rpprob\" id=\"rpcurva\"></div>';",
  "      o += mappaReplay(d);",
  "      o += '<div class=\"rpctl\"><div class=\"rplab\"><span>Inizio</span><span>' + (d.stato === \"inWar\" ? \"Adesso\" : d.stato === \"warEnded\" ? \"Fine\" : \"\") + '</span></div><input type=\"range\" class=\"rpsl\" id=\"rpsl\" min=\"0\" max=\"' + d.att.length + '\" step=\"1\" value=\"0\">' +",
  "        '<div class=\"rpbtns\"><button data-rp=\"inizio\" aria-label=\"Inizio\">⏮</button><button data-rp=\"prima\" aria-label=\"Attacco prima\">◀</button><button class=\"play\" id=\"rpplay\" data-rp=\"play\" aria-label=\"Play\">▶</button><button data-rp=\"dopo\" aria-label=\"Attacco dopo\">▶|</button><button data-rp=\"fine\" aria-label=\"Fine\">⏭</button><button class=\"vel\" id=\"rpvel\" data-rp=\"vel\" aria-label=\"Velocità\">1×</button></div></div>';",
  "      pn.innerHTML = o;",
  "      pn.oninput = function (ev) { if (ev.target.id === \"rpsl\") vaiReplay(Number(ev.target.value)); };",
  "      pn.onclick = function (ev) {",
  "        var b = ev.target.closest(\"[data-rp]\");",
  "        if (b) {",
  "          var c = b.getAttribute(\"data-rp\"); tick();",
  "          if (c === \"play\") playReplay();",
  "          else if (c === \"inizio\") vaiReplay(0);",
  "          else if (c === \"fine\") vaiReplay(RP.d.att.length);",
  "          else if (c === \"prima\") vaiReplay(RP.k - 1);",
  "          else if (c === \"dopo\") { clearTimeout(RP.timer); RP.timer = null; RP.k = Math.min(RP.d.att.length, RP.k + 1); aggiornaReplay(true); }",
  "          else if (c === \"vel\") { RP.v = (RP.v + 1) % RPV.length; aggiornaReplay(false); }",
  "          return;",
  "        }",
  "        if (ev.target.id === \"rpseek\") {",
  "          var r = ev.target.getBoundingClientRect();",
  "          vaiReplay(Math.round(((ev.clientX - r.left) / r.width) * RP.d.att.length));",
  "        }",
  "      };",
  "      aggiornaReplay(false);",
  "      calcolaCurva();",
  "      if (d.att.length && d.stato !== \"preparation\") playReplay();",
  "    }).catch(function (x) { if (RP === mio) pn.innerHTML = '<div class=\"grab\"></div>' + errore(x.message); });",
  "  }",
  "  function caricaArchivio() {",
  "    if (S.rlist || S.rlistCalc) return;",
  "    S.rlistCalc = true;",
  "    api(\"/api/replay/lista\").then(function (d) { S.rlist = d; }).catch(function () { S.rlist = { guerre: [] }; })",
  "      .then(function () { S.rlistCalc = false; if (S.tab === \"guerra\") { var y = window.scrollY; viewGuerra(); window.scrollTo(0, y); } });",
  "  }",
  "  function archivio() {",
  "    var d = S.rlist;",
  "    if (!d) return '<div class=\"sec\">📼 Guerre passate</div><div class=\"sk\"></div>';",
  "    var l = (d.guerre || []).slice(0, 15);",
  "    var o = '<div class=\"sec\">📼 Guerre passate</div>';",
  "    if (!l.length) return o + '<div class=\"empty\" style=\"padding:16px\">' + (d.haKv === false ? \"Per salvare i replay serve lo spazio KV <b>STORICO</b>.\" : \"Ancora nessun replay salvato.<br>Il bot salva ogni guerra quando finisce.\") + \"</div>\";",
  "    return o + '<div class=\"rparch\">' + l.map(function (g) {",
  "      var ic = g.e === \"vinta\" ? \"🏆\" : g.e === \"persa\" ? \"❌\" : \"🤝\";",
  "      return '<div class=\"row\" data-replay=\"' + e(g.id) + '\"><div class=\"rk m\">' + ic + '</div><div class=\"mid\"><div class=\"nm\">' + (g.tipo === \"cwl\" ? \"🎖️ \" : \"\") + e(g.avv) + '</div><div class=\"sub\">' + dataLunga(g.fine) + (g.tipo === \"cwl\" ? \" · CWL\" : \" · guerra\") + '</div></div><div class=\"val\"><b>' + (g.sc ? g.sc[0] + \"–\" + g.sc[1] : \"\") + '</b><span class=\"muted\" style=\"font-size:12px\">🎬 rivedi</span></div></div>';",
  "    }).join(\"\") + \"</div>\";",
  "  }",
  "",
  "  /* ---------- scheda Guerra ---------- */",
  "  // stemma di un clan; se l'API non lo dà, uno scudo al suo posto",
  "  function stemmaImg(u, cls) {",
  "    cls = cls || \"big\";",
  "    return u ? '<img class=\"stm ' + cls + '\" src=\"' + e(u) + '\" alt=\"\" onerror=\"this.style.opacity=0\">' : '<span class=\"stm ' + cls + ' vuoto\">🛡️</span>';",
  "  }",
  "  function caricaCwl() {",
  "    api(\"/api/cwl\").then(function (d) { S.cwl = d; }).catch(function () { S.cwl = { attiva: false }; })",
  "      .then(function () { if (S.tab === \"guerra\") { var y = window.scrollY; viewGuerra(); window.scrollTo(0, y); } });",
  "  }",
  "  // classifica del girone CWL con gli stemmi, e risultato di ogni giornata",
  "  function gironeCwl() {",
  "    var d = S.cwl, o = '<div class=\"sec\">Girone CWL</div>';",
  "    if (!d) return o + '<div class=\"sk\"></div>';",
  "    if (!d.attiva || !d.classifica.length) return \"\";",
  "    d.classifica.forEach(function (c, i) {",
  "      o += '<div class=\"row' + (c.noi ? \" noi\" : \"\") + '\" style=\"cursor:default\"><div class=\"rk' + (i < 3 ? \" m\" : \"\") + '\">' + medaglia(i) + \"</div>\" + stemmaImg(c.stemma, \"pic\") +",
  "        '<div class=\"mid\"><div class=\"nm\">' + e(c.nome) + '</div><div class=\"sub\">Liv. ' + c.livello + \" · \" + (c.vinte === 1 ? \"1 vinta\" : c.vinte + \" vinte\") + \" · 💥 \" + Math.round(c.distr) + '%</div></div><div class=\"val\"><b>★ ' + c.stelle + \"</b></div></div>\";",
  "    });",
  "    if (d.risultati.length) {",
  "      o += '<div class=\"card\" style=\"padding:8px 14px\">' + d.risultati.map(function (x) {",
  "        var ic = x.stato === \"warEnded\" ? (x.esito === \"vinta\" ? \"🏆\" : x.esito === \"persa\" ? \"❌\" : \"🤝\") : x.stato === \"inWar\" ? \"⚔️\" : \"🛡️\";",
  "        return '<div class=\"gcwl\"><span class=\"gn\">' + x.n + \"</span>\" + stemmaImg(x.stemma, \"mini2\") + '<div class=\"mid nm\" style=\"font-size:15px\">' + e(x.avv) + '</div><span class=\"ris\">' + ic + \" \" + (x.stato === \"preparation\" ? \"domani\" : x.noi + \" – \" + x.loro) + \"</span></div>\";",
  "      }).join(\"\") + \"</div>\";",
  "    }",
  "    return o + '<div class=\"muted center\" style=\"font-size:12px;margin:6px 0 4px\">Stelle in classifica: stelle fatte + 10 per ogni giornata vinta.</div>';",
  "  }",
  "  function stelle(r, tot) {",
  "    var s = \"\";",
  "    for (var i = 0; i < tot; i++) s += i < r ? \"★\" : \"☆\";",
  "    return '<span class=\"stars\"><span class=\"f\">' + s.slice(0, r) + '</span><span class=\"e\">' + s.slice(r) + \"</span></span>\";",
  "  }",
  "  function viewGuerra() {",
  "    var g = S.home.guerra;",
  "    if (!g) { caricaArchivio(); view.innerHTML = '<div class=\"empty\">🕊️<br>Il clan non è in guerra in questo momento.</div>' + archivio(); return; }",
  "    var titolo = g.tipo === \"cwl\" ? \"🎖️ CWL · Giornata \" + g.giornata + \"/\" + g.giornate : \"⚔️ Guerra\";",
  "    var chip = g.stato === \"inWar\" ? '<span class=\"pill ok\">in battaglia</span>' : g.stato === \"preparation\" ? '<span class=\"pill l\">preparazione</span>' : g.esito === \"vinta\" ? '<span class=\"pill ok\">vinta</span>' : g.esito === \"persa\" ? '<span class=\"pill bad\">persa</span>' : '<span class=\"pill\">pareggio</span>';",
  "    var o = '<div class=\"hero\"><div class=\"muted\" style=\"font-size:12px;letter-spacing:.1em;text-transform:uppercase\">' + titolo + \" \" + chip + '</div>';",
  "    if (g.noi.stemma || g.avversario.stemma)",
  "      o += '<div class=\"vs\"><div class=\"lato\">' + stemmaImg(g.noi.stemma) + '<div class=\"vn\">' + e(g.noi.nome || \"Noi\") + '</div></div><div class=\"vsx\">VS</div><div class=\"lato\">' + stemmaImg(g.avversario.stemma) + '<div class=\"vn\">' + e(g.avversario.nome) + \"</div></div></div>\";",
  "    else o += '<div class=\"hname\" style=\"font-size:22px;margin-top:6px\">contro ' + e(g.avversario.nome) + \"</div>\";",
  "    o += '<div class=\"score\"><b>' + g.noi.stelle + '</b><span>–</span><b>' + g.loro.stelle + '</b></div>';",
  "    o += '<div class=\"center muted\">💥 ' + g.noi.distr.toFixed(1).replace(\".\", \",\") + \"% – \" + g.loro.distr.toFixed(1).replace(\".\", \",\") + \"%</div>\";",
  "    var t = g.stato === \"preparation\" ? \"La battaglia inizia tra \" : g.stato === \"inWar\" ? \"Finisce tra \" : \"\";",
  "    if (t) o += '<div class=\"center\" style=\"margin-top:10px;font-weight:800;color:var(--gold)\" id=\"cd\" data-t=\"' + (g.stato === \"preparation\" ? g.inizio : g.fine) + '\" data-p=\"' + t + '\">' + t + dur((g.stato === \"preparation\" ? g.inizio : g.fine) - Date.now()) + \"</div>\";",
  "    if (g.stato !== \"warEnded\" && !(S.prevFin && S.prevFin.errore && S.prevFin.id === g.id)) { o += riquadroPrev(); calcolaPrevFin(); }",
  "    o += \"</div>\";",
  "    o += '<button class=\"btn\" data-replay=\"live\" style=\"margin:0 0 4px\">' + (g.stato === \"preparation\" ? \"🔮 Previsione e mappa della guerra\" : \"🎬 Replay della guerra e previsione\") + \"</button>\";",
  "    var usati = g.membri.reduce(function (a, m) { return a + m.att.length; }, 0), tot = g.membri.length * g.per;",
  "    if (g.stato !== \"preparation\") o += '<div class=\"card\"><div style=\"display:flex;justify-content:space-between;font-weight:700\"><span>Attacchi usati</span><span>' + usati + \"/\" + tot + '</span></div><div class=\"bar\" style=\"height:8px\"><i style=\"width:' + (tot ? Math.round((usati / tot) * 100) : 0) + '%\"></i></div></div>';",
  "    if (g.tipo === \"cwl\") o += gironeCwl();",
  "    o += '<div class=\"sec\">I nostri</div>';",
  "    g.membri.forEach(function (m) {",
  "      var att = m.att.map(function (a) { return stelle(a.s, 3) + ' <span class=\"muted\" style=\"font-size:12px\">' + Math.round(a.d) + \"%\" + (a.b ? \" → \" + a.b : \"\") + \"</span>\"; }).join(\"<br>\");",
  "      var manca = g.stato === \"inWar\" && m.manca > 0 ? '<span class=\"miss\">manca ' + (m.manca === 1 ? \"1 attacco\" : m.manca + \" attacchi\") + \"</span>\" : \"\";",
  "      o += '<div class=\"row\" data-tag=\"' + e(m.tag) + '\"><div class=\"rk\">' + m.pos + '</div><div class=\"mid\"><div class=\"nm\">' + e(m.nome) + '</div><div class=\"sub\">Municipio ' + m.th + '</div></div><div class=\"val\" style=\"min-width:110px\">' + (att || (g.stato === \"preparation\" ? '<span class=\"muted\">—</span>' : \"\")) + (att && manca ? \"<br>\" : \"\") + manca + \"</div></div>\";",
  "    });",
  "    o += '<div class=\"sec\">Basi nemiche</div>';",
  "    g.nemici.forEach(function (m) {",
  "      o += '<div class=\"row\" style=\"cursor:default\"><div class=\"rk\">' + m.pos + '</div><div class=\"mid\"><div class=\"nm\">' + e(m.nome) + '</div><div class=\"sub\">Municipio ' + m.th + '</div></div><div class=\"val\">' + stelle(m.best, 3) + (g.stato !== \"warEnded\" ? '<br><button class=\"mini\" data-att=\"' + m.pos + '\">🤖 Attacco</button>' : \"\") + \"</div></div>\";",
  "    });",
  "    caricaArchivio();",
  "    o += archivio();",
  "    view.innerHTML = o;",
  "  }",
  "",
  "  /* ---------- scheda Grafici ---------- */",
  "  var GR = [[\"don\", \"🎁 Donazioni\"], [\"tr\", \"🏆 Trofei\"], [\"punti\", \"📈 Punti clan\"], [\"cap\", \"💰 Capitale\"], [\"war\", \"⚔️ Guerre\"], [\"th\", \"🏯 Municipi\"]];",
  "  // filtri di partenza; le scelte di ognuno restano salvate sul suo telefono",
  "  var GF0 = { periodo: 30, chi: \"top5\", scelti: [], vistaDon: \"membri\", vistaCap: \"oro\", vistaWar: \"stelle\", tipoWar: \"tutte\", nWar: 10, nCap: 8 };",
  "  S.gf = (function () { try { return Object.assign({}, GF0, JSON.parse(localStorage.getItem(\"grafici\") || \"{}\")); } catch (x) { return Object.assign({}, GF0); } })();",
  "  S.gSel = {}; S.gNasc = {};",
  "  function salvaGf() { try { localStorage.setItem(\"grafici\", JSON.stringify(S.gf)); } catch (x) {} }",
  "  function rigrafici() { var y = window.scrollY; viewGrafici(); window.scrollTo(0, y); }",
  "  function segG(k, opz) { return '<div class=\"seg\">' + opz.map(function (x) { return '<button class=\"' + (String(S.gf[k]) === String(x[0]) ? \"on\" : \"\") + '\" data-gf=\"' + k + '\" data-gv=\"' + x[0] + '\">' + x[1] + \"</button>\"; }).join(\"\") + \"</div>\"; }",
  "  function filtro(et, html) { return '<div class=\"frow2\"><span class=\"fl\">' + et + \"</span>\" + html + \"</div>\"; }",
  "  function kpi(l) { return '<div class=\"kpis\">' + l.map(function (k) { return '<div class=\"stat\"><b' + (k.c ? ' style=\"color:' + k.c + '\"' : \"\") + \">\" + k.v + \"</b><span>\" + k.t + \"</span></div>\"; }).join(\"\") + \"</div>\"; }",
  "  function piu(x) { return (x > 0 ? \"+\" : x < 0 ? \"−\" : \"\") + n(Math.abs(x)); }",
  "  function colPiu(x) { return x > 0 ? \"var(--ok)\" : x < 0 ? \"var(--bad)\" : \"\"; }",
  "  function primo(v) { for (var i = 0; i < v.length; i++) if (v[i] != null) return v[i]; return null; }",
  "  function ultimo(v) { for (var i = v.length - 1; i >= 0; i--) if (v[i] != null) return v[i]; return null; }",
  "  function dec(x, k) { return Number(x).toFixed(k).replace(\".\", \",\"); }",
  "  // primo giorno del periodo scelto (più il giorno prima, come punto di partenza)",
  "  function inizio(s) {",
  "    var lim = new Date(Date.now() - S.gf.periodo * 86400000).toISOString().slice(0, 10);",
  "    for (var i = 0; i < s.giorni.length; i++) if (s.giorni[i] >= lim) return Math.max(0, i - 1);",
  "    return Math.max(0, s.giorni.length - 2);",
  "  }",
  "  // truppe donate dall'inizio del periodo: a inizio stagione le donazioni ripartono da zero e il conto ne tiene conto",
  "  function cumDon(v, da) {",
  "    var out = [], tot = 0, prev = null;",
  "    for (var i = da; i < v.length; i++) {",
  "      var x = v[i];",
  "      if (x == null) { out.push(null); continue; }",
  "      if (prev != null) tot += x >= prev ? x - prev : x;",
  "      out.push(tot); prev = x;",
  "    }",
  "    return { v: out, tot: tot };",
  "  }",
  "  // chi mostrare nel grafico: i migliori, io e i migliori, oppure quelli scelti a mano",
  "  function scelta(lista, valore) {",
  "    var io = S.home && S.home.io, chi = S.gf.chi;",
  "    if (chi === \"scelti\" && S.gf.scelti.length) { var l = lista.filter(function (x) { return S.gf.scelti.indexOf(x.tag) >= 0; }); if (l.length) return l; }",
  "    var ord = lista.slice().sort(function (a, b) { return valore(b) - valore(a); });",
  "    if (chi === \"io\" && io) return lista.filter(function (x) { return x.tag === io; }).concat(ord.filter(function (x) { return x.tag !== io; }).slice(0, 4));",
  "    return ord.slice(0, chi === \"top10\" ? 10 : 5);",
  "  }",
  "  function filtroChi() {",
  "    var o = [[\"top5\", \"Top 5\"], [\"top10\", \"Top 10\"]];",
  "    if (S.home && S.home.io) o.push([\"io\", \"Io\"]);",
  "    if (S.gf.scelti.length) o.push([\"scelti\", \"Scelti\"]);",
  "    return filtro(\"Chi\", '<div style=\"display:flex;gap:6px;align-items:center;min-width:0\">' + segG(\"chi\", o) + '<button class=\"mini\" style=\"margin-top:0\" data-gpick=\"1\" aria-label=\"Scegli i membri\">✏️</button></div>');",
  "  }",
  "  function colora(serie) { var io = S.home && S.home.io; serie.forEach(function (x, i) { if (!x.c) x.c = COL[i % COL.length]; if (io && x.tag === io) x.spesso = true; }); return serie; }",
  "  function visibili(serie) { return serie.filter(function (x) { return !S.gNasc[x.n]; }); }",
  "  function riquadro(titolo, corpo, nota) { return '<div class=\"card gcard\"><h3 class=\"gt\">' + titolo + \"</h3>\" + corpo + (nota ? '<div class=\"muted\" style=\"font-size:12px;margin-top:8px\">' + nota + \"</div>\" : \"\") + \"</div>\"; }",
  "  function linee(serie, giorni, opt) { return lineChart(visibili(serie), giorni, opt) || '<div class=\"empty\" style=\"padding:20px\">Nessuna linea da mostrare: tocca un nome qui sotto per riaccenderla.</div>'; }",
  "  // classifica del periodo: tocca un nome per aprire il suo profilo",
  "  function classifica(titolo, l, vuoto) {",
  "    var o = '<div class=\"sec\">' + titolo + \"</div>\";",
  "    if (!l.length) return o + '<div class=\"empty\" style=\"padding:16px\">' + (vuoto || \"Nessuno.\") + \"</div>\";",
  "    l.forEach(function (x, i) {",
  "      o += '<div class=\"row\" data-tag=\"' + e(x.tag) + '\"><div class=\"rk' + (i < 3 ? \" m\" : \"\") + '\">' + medaglia(i) + '</div><div class=\"mid\"><div class=\"nm\">' + e(x.nome) + '</div><div class=\"sub\">' + e(x.sub) + \"</div></div>\" +",
  "        '<div class=\"val\"><b' + (x.c ? ' style=\"color:' + x.c + '\"' : \"\") + \">\" + x.val + '</b><div class=\"bar\"><i style=\"width:' + Math.max(4, Math.round(Math.min(1, x.fr) * 100)) + \"%\" + (x.c ? \";background:\" + x.c : \"\") + '\"></i></div></div></div>';",
  "    });",
  "    return o;",
  "  }",
  "  function elencoNomi(titolo, l) { return l.length ? '<div class=\"card\"><div class=\"nm\">' + titolo + \" (\" + l.length + ')</div><div class=\"sub\" style=\"white-space:normal;margin-top:4px\">' + l.map(function (x) { return e(x.nome); }).join(\", \") + \"</div></div>\" : \"\"; }",
  "  function dettaglio(testo) { return '<div class=\"gdet' + (testo ? \"\" : \" muted\") + '\">' + (testo || \"👆 Tocca una barra per il dettaglio.\") + \"</div>\"; }",
  "",
  "  function graficoDon(s, anim) {",
  "    var da = inizio(s), gg = s.giorni.slice(da), o = \"\", giorn = [], etich = [], i;",
  "    var calc = s.membri.map(function (m) { var c = cumDon(m.don, da); return { tag: m.tag, nome: m.nome, v: c.v, tot: c.tot }; });",
  "    for (i = da + 1; i < s.giorni.length; i++) {",
  "      var t = 0;",
  "      s.membri.forEach(function (m) { var a = m.don[i - 1], b = m.don[i]; if (a != null && b != null) t += b >= a ? b - a : b; });",
  "      giorn.push(t); etich.push(dmy(s.giorni[i]));",
  "    }",
  "    var tot = calc.reduce(function (a, x) { return a + x.tot; }, 0), attivi = calc.filter(function (x) { return x.tot > 0; }).length, bi = -1;",
  "    giorn.forEach(function (v, j) { if (bi < 0 || v > giorn[bi]) bi = j; });",
  "    o += kpi([{ v: cp(tot), t: \"🎁 Donate dal clan\" }, { v: cp(Math.round(tot / Math.max(1, giorn.length))), t: \"📅 Media al giorno\" }, { v: bi >= 0 ? cp(giorn[bi]) : \"–\", t: \"🔥 Giorno migliore\" + (bi >= 0 ? \" · \" + etich[bi] : \"\") }, { v: attivi + \"/\" + calc.length, t: \"🙋 Hanno donato\" }]);",
  "    var f = filtro(\"Periodo\", segG(\"periodo\", [[7, \"7 g\"], [30, \"30 g\"], [90, \"90 g\"]])) + filtro(\"Vista\", segG(\"vistaDon\", [[\"membri\", \"👥 Membri\"], [\"clan\", \"📊 Al giorno\"]]));",
  "    if (S.gf.vistaDon !== \"clan\") f += filtroChi();",
  "    o += '<div class=\"card filtri\">' + f + \"</div>\";",
  "    if (S.gf.vistaDon === \"clan\") {",
  "      var sel = S.gSel.don;",
  "      o += riquadro(\"Truppe donate dal clan, giorno per giorno\", barChart(etich, giorn, { key: \"don\", sel: sel, anim: anim, colore: \"#5cc8ff\" }) +",
  "        dettaglio(sel != null && giorn[sel] != null ? \"<b>\" + e(giornoLungo(s.giorni[da + 1 + sel])) + \"</b> · \" + n(giorn[sel]) + \" truppe donate\" : \"\"));",
  "    } else {",
  "      var serie = colora(scelta(calc, function (x) { return x.tot; }).map(function (x) { return { n: x.nome, tag: x.tag, v: x.v }; }));",
  "      var media = gg.map(function (_, j) { var t = 0, c = 0; calc.forEach(function (x) { if (x.v[j] != null) { t += x.v[j]; c++; } }); return c ? Math.round(t / c) : null; });",
  "      serie.push({ n: \"Media del clan\", v: media, c: \"#ffffff\", dash: true });",
  "      o += riquadro(\"Truppe donate nel periodo\", linee(serie, gg, { anim: anim, zero: true }) + legenda(serie), \"👆 Tocca o trascina sul grafico per leggere i valori. Tocca un nome per nasconderlo.\");",
  "    }",
  "    var top = calc.filter(function (x) { return x.tot > 0; }).sort(function (a, b) { return b.tot - a.tot; }).slice(0, 10), mx = top.length ? top[0].tot : 1;",
  "    o += classifica(\"🏅 Chi ha donato di più\", top.map(function (x) { return { tag: x.tag, nome: x.nome, sub: \"media \" + n(Math.round(x.tot / Math.max(1, giorn.length))) + \" al giorno\", val: cp(x.tot), fr: x.tot / mx }; }), \"Nessuna donazione nel periodo.\");",
  "    o += elencoNomi(\"😴 Nessuna donazione nel periodo\", calc.filter(function (x) { return x.tot === 0 && ultimo(x.v) != null; }));",
  "    return o;",
  "  }",
  "",
  "  function graficoTr(s, anim) {",
  "    var da = inizio(s), gg = s.giorni.slice(da), o = \"\";",
  "    var calc = s.membri.map(function (m) { var v = m.tr.slice(da), a = primo(v), b = ultimo(v); return { tag: m.tag, nome: m.nome, v: v, ora: b, delta: a != null && b != null ? b - a : 0 }; }).filter(function (x) { return x.ora != null; });",
  "    if (!calc.length) return '<div class=\"empty\">Nessun dato nel periodo.</div>';",
  "    var med = calc.reduce(function (a, x) { return a + x.ora; }, 0) / calc.length, medD = calc.reduce(function (a, x) { return a + x.delta; }, 0) / calc.length;",
  "    var su = calc.slice().sort(function (a, b) { return b.delta - a.delta; }), giu = calc.slice().sort(function (a, b) { return a.delta - b.delta; });",
  "    o += kpi([",
  "      { v: n(Math.round(med)), t: \"🏆 Trofei medi\" },",
  "      { v: piu(Math.round(medD)), t: \"📈 Variazione media\", c: colPiu(Math.round(medD)) },",
  "      { v: su[0].delta > 0 ? piu(su[0].delta) : \"–\", t: \"🚀 \" + (su[0].delta > 0 ? e(su[0].nome) : \"Nessuno è salito\"), c: \"var(--ok)\" },",
  "      { v: giu[0].delta < 0 ? piu(giu[0].delta) : \"–\", t: \"📉 \" + (giu[0].delta < 0 ? e(giu[0].nome) : \"Nessuno è sceso\"), c: \"var(--bad)\" },",
  "    ]);",
  "    o += '<div class=\"card filtri\">' + filtro(\"Periodo\", segG(\"periodo\", [[7, \"7 g\"], [30, \"30 g\"], [90, \"90 g\"]])) + filtroChi() + \"</div>\";",
  "    var serie = colora(scelta(calc, function (x) { return x.ora; }).map(function (x) { return { n: x.nome, tag: x.tag, v: x.v }; }));",
  "    serie.push({ n: \"Media del clan\", v: gg.map(function (_, j) { var t = 0, c = 0; calc.forEach(function (x) { if (x.v[j] != null) { t += x.v[j]; c++; } }); return c ? Math.round(t / c) : null; }), c: \"#ffffff\", dash: true });",
  "    o += riquadro(\"Trofei nel tempo\", linee(serie, gg, { anim: anim }) + legenda(serie), \"👆 Tocca o trascina sul grafico per leggere i valori. Tocca un nome per nasconderlo.\");",
  "    var sali = su.filter(function (x) { return x.delta > 0; }).slice(0, 8), scesi = giu.filter(function (x) { return x.delta < 0; }).slice(0, 5);",
  "    o += classifica(\"🚀 Chi è salito di più\", sali.map(function (x) { return { tag: x.tag, nome: x.nome, sub: \"ora \" + n(x.ora) + \" trofei\", val: piu(x.delta), c: \"var(--ok)\", fr: x.delta / sali[0].delta }; }), \"Nessuno è salito nel periodo.\");",
  "    if (scesi.length) o += classifica(\"📉 Chi è sceso di più\", scesi.map(function (x) { return { tag: x.tag, nome: x.nome, sub: \"ora \" + n(x.ora) + \" trofei\", val: piu(x.delta), c: \"var(--bad)\", fr: x.delta / scesi[0].delta }; }));",
  "    return o;",
  "  }",
  "",
  "  function graficoPunti(s, anim) {",
  "    var da = inizio(s), gg = s.giorni.slice(da), v = s.punti.slice(da), a = primo(v), b = ultimo(v), num = v.filter(function (x) { return x != null; });",
  "    var membri = gg.map(function (_, j) { var c = 0; s.membri.forEach(function (m) { if (m.tr[da + j] != null) c++; }); return c || null; });",
  "    var o = kpi([",
  "      { v: n(b), t: \"📈 Punti clan oggi\" },",
  "      { v: piu(b - a), t: \"↕️ Variazione nel periodo\", c: colPiu(b - a) },",
  "      { v: n(Math.max.apply(null, num)), t: \"🔝 Massimo nel periodo\" },",
  "      { v: ultimo(membri) + \"/50\", t: \"👥 Membri oggi\" },",
  "    ]);",
  "    o += '<div class=\"card filtri\">' + filtro(\"Periodo\", segG(\"periodo\", [[7, \"7 g\"], [30, \"30 g\"], [90, \"90 g\"]])) + \"</div>\";",
  "    o += riquadro(\"Punti clan\", lineChart([{ n: \"Punti clan\", v: v, c: \"#ffd23f\" }], gg, { area: true, anim: anim }), \"👆 Tocca o trascina sul grafico per leggere i valori.\");",
  "    o += riquadro(\"👥 Membri nel clan\", lineChart([{ n: \"Membri\", v: membri, c: \"#7fe05a\" }], gg, { area: true, anim: anim, intero: true }), \"Quanti membri c'erano ogni giorno: i cali sono uscite, le salite nuovi ingressi.\");",
  "    return o;",
  "  }",
  "",
  "  function graficoCap(s, anim) {",
  "    var tutti = s.capitale, l = tutti.slice(-(S.gf.nCap || 99)), o = \"\", vista = S.gf.vistaCap;",
  "    if (!l.length) return '<div class=\"empty\">🏰<br>Nessun weekend della Capitale finito.</div>';",
  "    var somma = function (k) { return l.reduce(function (a, x) { return a + (x[k] || 0); }, 0); }, bi = 0;",
  "    l.forEach(function (x, j) { if (x.totale > l[bi].totale) bi = j; });",
  "    o += kpi([",
  "      { v: cp(Math.round(somma(\"totale\") / l.length)), t: \"💰 Media per weekend\" },",
  "      { v: cp(l[bi].totale), t: \"🔥 Miglior weekend · \" + dt(l[bi].fine) },",
  "      { v: n(Math.round(somma(\"totale\") / Math.max(1, somma(\"att\")))), t: \"⚔️ Oro per attacco\" },",
  "      { v: dec(somma(\"part\") / l.length, 1), t: \"👥 Partecipanti medi\" },",
  "    ]);",
  "    o += '<div class=\"card filtri\">' + filtro(\"Weekend\", segG(\"nCap\", [[4, \"Ultimi 4\"], [8, \"Ultimi 8\"], [99, \"Tutti\"]])) + filtro(\"Mostra\", segG(\"vistaCap\", [[\"oro\", \"💰 Oro\"], [\"part\", \"👥 Persone\"], [\"media\", \"⚔️ Per attacco\"]])) + \"</div>\";",
  "    var val = l.map(function (x) { return vista === \"part\" ? x.part : vista === \"media\" ? (x.att ? Math.round(x.totale / x.att) : 0) : x.totale; });",
  "    var sel = S.gSel.cap, x = sel != null ? l[sel] : null;",
  "    var titolo = vista === \"part\" ? \"Partecipanti per weekend\" : vista === \"media\" ? \"Oro per attacco, per weekend\" : \"Oro saccheggiato per weekend\";",
  "    o += riquadro(titolo, barChart(l.map(function (y) { return dt(y.fine); }), val, { key: \"cap\", sel: sel, anim: anim, colore: vista === \"part\" ? \"#7fe05a\" : vista === \"media\" ? \"#5cc8ff\" : \"#ffd23f\", fmt: vista === \"part\" ? n : kf }) +",
  "      dettaglio(x ? \"<b>Weekend finito il \" + e(dataLunga(x.fine)) + \"</b><br>💰 \" + n(x.totale) + \" oro · ⚔️ \" + n(x.att) + \" attacchi · 👥 \" + x.part + \" partecipanti · \" + n(x.att ? Math.round(x.totale / x.att) : 0) + \" per attacco\" : \"\"));",
  "    var k = S.home && S.home.capitale, mm = (S.home ? S.home.membri : []).filter(function (y) { return y.bottino > 0; }).sort(function (a, b) { return b.bottino - a.bottino; }).slice(0, 10);",
  "    o += classifica(k && k.attivo ? \"🏆 Saccheggiatori · in corso\" : \"🏆 Saccheggiatori · ultimo weekend\", mm.map(function (y) { return { tag: y.tag, nome: y.nome, sub: \"⚔️ \" + y.att + \"/\" + y.lim + \" attacchi · \" + n(y.att ? Math.round(y.bottino / y.att) : 0) + \" per attacco\", val: kf(y.bottino), fr: y.bottino / mm[0].bottino }; }), \"Nessun attacco ancora.\");",
  "    if (k && k.attivo) o += elencoNomi(\"😴 Ancora nessun attacco\", (S.home.membri || []).filter(function (y) { return !y.att; }));",
  "    return o;",
  "  }",
  "",
  "  function graficoWar(s, anim) {",
  "    var o = '<div class=\"card filtri\">' + filtro(\"Tipo\", segG(\"tipoWar\", [[\"tutte\", \"Tutte\"], [\"guerra\", \"⚔️ Guerre\"], [\"cwl\", \"🎖️ CWL\"]])) + filtro(\"Quante\", segG(\"nWar\", [[5, \"Ultime 5\"], [10, \"Ultime 10\"], [99, \"Tutte\"]])) +",
  "      filtro(\"Mostra\", segG(\"vistaWar\", [[\"stelle\", \"⭐ Stelle\"], [\"perc\", \"🎯 % attacchi\"], [\"media\", \"✨ Stelle/att.\"]])) + \"</div>\";",
  "    if (!s.haKv) return o + '<div class=\"empty\">🗄️<br>Per lo storico serve lo spazio KV <b>STORICO</b>.</div>';",
  "    var t = S.gf.tipoWar, vista = S.gf.vistaWar;",
  "    var l = s.guerre.filter(function (g) { return t === \"tutte\" || (t === \"cwl\" ? g.tipo === \"cwl\" : g.tipo !== \"cwl\"); }).slice(-(S.gf.nWar || 99));",
  "    if (!l.length) return o + '<div class=\"empty\">⚔️<br>Nessuna guerra salvata con questi filtri.<br>Il bot le registra quando finiscono.</div>';",
  "    var S_ = 0, F = 0, D = 0;",
  "    l.forEach(function (g) { S_ += g.s; F += g.f; D += g.d; });",
  "    o = kpi([",
  "      { v: l.length, t: \"⚔️ Guerre\" },",
  "      { v: n(S_), t: \"⭐ Stelle fatte\" },",
  "      { v: (D ? Math.round((F / D) * 100) : 0) + \"%\", t: \"🎯 Attacchi usati\", c: D && F / D >= 0.9 ? \"var(--ok)\" : D && F / D < 0.75 ? \"var(--bad)\" : \"\" },",
  "      { v: F ? dec(S_ / F, 2) : \"–\", t: \"✨ Stelle per attacco\" },",
  "    ]) + o;",
  "    var val = l.map(function (g) { return vista === \"perc\" ? (g.d ? Math.round((g.f / g.d) * 100) : 0) : vista === \"media\" ? (g.f ? Math.round((g.s / g.f) * 100) / 100 : 0) : g.s; });",
  "    var col = l.map(function (g) { return vista === \"perc\" ? \"#7fe05a\" : vista === \"media\" ? \"#5cc8ff\" : g.tipo === \"cwl\" ? \"#e27bff\" : \"#ffd23f\"; });",
  "    var sel = S.gSel.war, g = sel != null ? l[sel] : null;",
  "    var fmt = vista === \"perc\" ? function (x) { return x + \"%\"; } : vista === \"media\" ? function (x) { return dec(x, 1); } : n;",
  "    var leg = vista === \"stelle\" && t === \"tutte\" ? '<div class=\"leg\" style=\"justify-content:center\"><span class=\"lg\"><i style=\"display:inline-block;width:10px;height:10px;border-radius:3px;margin-right:6px;background:#ffd23f\"></i>Guerra</span><span class=\"lg\"><i style=\"display:inline-block;width:10px;height:10px;border-radius:3px;margin-right:6px;background:#e27bff\"></i>CWL</span></div>' : \"\";",
  "    o += riquadro(vista === \"perc\" ? \"Attacchi usati per guerra\" : vista === \"media\" ? \"Stelle per attacco, per guerra\" : \"Stelle per guerra\", barChart(l.map(function (y) { return dt(y.fine); }), val, { key: \"war\", sel: sel, anim: anim, colori: col, fmt: fmt }) + leg +",
  "      dettaglio(g ? \"<b>\" + (g.tipo === \"cwl\" ? \"🎖️ CWL\" : \"⚔️ Guerra\") + \" contro \" + e(g.avv) + \"</b><br>\" + e(dataLunga(g.fine)) + \" · ⭐ \" + g.s + \" stelle · 🎯 \" + g.f + \"/\" + g.d + \" attacchi\" + (g.f ? \" · \" + dec(g.s / g.f, 2) + \" stelle per attacco\" : \"\") : \"\"));",
  "    // rendimento di ogni membro nelle guerre scelte",
  "    var agg = {};",
  "    l.forEach(function (w) {",
  "      Object.keys(w.m || {}).forEach(function (tag) {",
  "        var x = w.m[tag], a = agg[tag] || (agg[tag] = { tag: tag, nome: x[0], f: 0, d: 0, s: 0, g: 0 });",
  "        a.nome = x[0]; a.f += x[1]; a.d += x[2]; a.s += x[3]; a.g++;",
  "      });",
  "    });",
  "    var lista = Object.keys(agg).map(function (k) { return agg[k]; });",
  "    if (!lista.length) return o;",
  "    var stelle = lista.filter(function (x) { return x.s > 0; }).sort(function (a, b) { return b.s - a.s || b.f / (b.d || 1) - a.f / (a.d || 1); }).slice(0, 10);",
  "    o += classifica(\"⭐ Più stelle\", stelle.map(function (x) { return { tag: x.tag, nome: x.nome, sub: \"🎯 \" + x.f + \"/\" + x.d + \" attacchi in \" + x.g + (x.g === 1 ? \" guerra\" : \" guerre\") + (x.f ? \" · \" + dec(x.s / x.f, 1) + \" a attacco\" : \"\"), val: \"★ \" + x.s, fr: x.s / stelle[0].s }; }));",
  "    var saltati = lista.filter(function (x) { return x.d > x.f; }).sort(function (a, b) { return b.d - b.f - (a.d - a.f); }).slice(0, 10);",
  "    o += classifica(\"⚠️ Attacchi saltati\", saltati.map(function (x) { return { tag: x.tag, nome: x.nome, sub: \"su \" + x.d + \" attacchi in \" + x.g + (x.g === 1 ? \" guerra\" : \" guerre\"), val: String(x.d - x.f), c: \"var(--bad)\", fr: (x.d - x.f) / (saltati[0].d - saltati[0].f) }; }), \"✅ Nessun attacco saltato!\");",
  "    return o;",
  "  }",
  "",
  "  function graficoTh(anim) {",
  "    var mm = (S.home && S.home.membri) || [], cnt = {};",
  "    if (!mm.length) return '<div class=\"empty\">Nessun membro.</div>';",
  "    mm.forEach(function (x) { cnt[x.th] = (cnt[x.th] || 0) + 1; });",
  "    var ths = Object.keys(cnt).map(Number).sort(function (a, b) { return b - a; }), sel = S.gSel.th;",
  "    var ruoli = { leader: 0, coLeader: 0, admin: 0, member: 0 };",
  "    mm.forEach(function (x) { if (ruoli[x.ruolo] != null) ruoli[x.ruolo]++; });",
  "    var o = kpi([",
  "      { v: dec(mm.reduce(function (a, x) { return a + (x.th || 0); }, 0) / mm.length, 1), t: \"🏯 Municipio medio\" },",
  "      { v: \"M\" + ths[0], t: \"🔝 Il più alto · \" + cnt[ths[0]] + (cnt[ths[0]] === 1 ? \" membro\" : \" membri\") },",
  "      { v: mm.length + \"/50\", t: \"👥 Membri\" },",
  "      { v: ruoli.leader + ruoli.coLeader + ruoli.admin, t: \"🎖️ Anziani o più\" },",
  "    ]);",
  "    o += riquadro(\"Membri per Municipio\", barChart(ths.map(function (t) { return \"M\" + t; }), ths.map(function (t) { return cnt[t]; }), { key: \"th\", sel: sel, anim: anim, colori: ths.map(function (_, i) { return COL[i % COL.length]; }), fmt: n }) + dettaglio(sel != null ? \"<b>Municipio \" + ths[sel] + \"</b>: \" + cnt[ths[sel]] + (cnt[ths[sel]] === 1 ? \" membro\" : \" membri\") + \" · elenco qui sotto\" : \"👆 Tocca una barra per vedere chi c'è.\"));",
  "    o += '<div class=\"card\"><div class=\"nm\">🎖️ Ruoli</div><div style=\"display:flex;flex-wrap:wrap;gap:6px;margin-top:8px\"><span class=\"pill l\" style=\"margin:0\">👑 Capo ' + ruoli.leader + '</span><span class=\"pill l\" style=\"margin:0\">Co-capi ' + ruoli.coLeader + '</span><span class=\"pill ok\" style=\"margin:0\">Anziani ' + ruoli.admin + '</span><span class=\"pill\" style=\"margin:0\">Membri ' + ruoli.member + \"</span></div></div>\";",
  "    if (sel != null) {",
  "      var chi = mm.filter(function (x) { return x.th === ths[sel]; }).sort(function (a, b) { return b.punteggio - a.punteggio; });",
  "      o += classifica(\"🏯 Municipio \" + ths[sel], chi.map(function (x) { return { tag: x.tag, nome: x.nome, sub: (RUOLI[x.ruolo] || \"Membro\") + \" · 🏆 \" + n(x.trofei) + \" · 🎁 \" + n(x.don), val: x.punteggio, fr: x.punteggio / 100 }; }));",
  "    }",
  "    return o;",
  "  }",
  "",
  "  function viewGrafici() {",
  "    var o = '<div class=\"chips\">' + GR.map(function (x) { return '<button class=\"chip' + (S.grafico === x[0] ? \" on\" : \"\") + '\" data-g=\"' + x[0] + '\">' + x[1] + \"</button>\"; }).join(\"\") + \"</div>\";",
  "    var s = S.storia, k = S.grafico;",
  "    if (k === \"th\") { view.innerHTML = o + graficoTh(animGrafico()); return; }",
  "    if (!s) { view.innerHTML = o + skel(); return; }",
  "    var anim = animGrafico();",
  "    if ((k === \"don\" || k === \"tr\" || k === \"punti\") && !s.haKv) o += '<div class=\"empty\">🗄️<br>Per lo storico serve lo spazio KV <b>STORICO</b>.<br>Le istruzioni sono in cima al codice del bot.</div>';",
  "    else if ((k === \"don\" || k === \"tr\" || k === \"punti\") && s.giorni.length < 2) o += '<div class=\"empty\">📅<br>Servono almeno 2 giorni di dati.<br>Il bot salva un punto al giorno: torna domani!</div>';",
  "    else if (k === \"don\") o += graficoDon(s, anim);",
  "    else if (k === \"tr\") o += graficoTr(s, anim);",
  "    else if (k === \"punti\") o += graficoPunti(s, anim);",
  "    else if (k === \"cap\") o += graficoCap(s, anim);",
  "    else o += graficoWar(s, anim);",
  "    view.innerHTML = o;",
  "  }",
  "  // le linee si disegnano con l'animazione solo quando cambia qualcosa, non a ogni aggiornamento automatico",
  "  function animGrafico() { var c = S.grafico + JSON.stringify(S.gf) + JSON.stringify(S.gNasc); var a = c !== S.gUlt; S.gUlt = c; return a; }",
  "",
  "  // scelta a mano dei membri da confrontare",
  "  function apriScelta() {",
  "    var pn = aprePannello(), sel = S.gf.scelti.slice(), q = \"\";",
  "    function lista() {",
  "      var l = S.storia.membri.filter(function (m) { return !q || m.nome.toLowerCase().indexOf(q) >= 0; }).sort(function (a, b) { return a.nome.localeCompare(b.nome); });",
  "      return l.map(function (m) { var on = sel.indexOf(m.tag) >= 0; return '<div class=\"row' + (on ? \" noi\" : \"\") + '\" data-gsel=\"' + e(m.tag) + '\"><div class=\"rk m\">' + (on ? \"✅\" : \"⬜\") + '</div><div class=\"mid\"><div class=\"nm\">' + e(m.nome) + \"</div></div></div>\"; }).join(\"\") || '<div class=\"empty\" style=\"padding:14px\">Nessun membro trovato.</div>';",
  "    }",
  "    function disegna() {",
  "      pn.innerHTML = '<div class=\"grab\"></div><h2 style=\"font-size:20px\">👥 Chi vuoi confrontare?</h2><div class=\"muted\" style=\"margin-top:4px\">Scegli fino a 8 membri: li vedrai nei grafici di donazioni e trofei.</div>' +",
  "        '<input class=\"q\" id=\"gcerca\" placeholder=\"Cerca il nome…\" autocomplete=\"off\" value=\"' + e(q) + '\"><div id=\"glista\">' + lista() + '</div><button class=\"btn\" data-gok=\"1\">✅ Fatto (' + sel.length + ')</button>' + (sel.length ? '<button class=\"btn s\" data-gazz=\"1\">Togli tutti</button>' : \"\");",
  "    }",
  "    pn.oninput = function (ev) { if (ev.target.id === \"gcerca\") { q = ev.target.value.toLowerCase(); document.getElementById(\"glista\").innerHTML = lista(); } };",
  "    pn.onclick = function (ev) {",
  "      var c = ev.target.closest(\"[data-gsel]\");",
  "      if (c) {",
  "        var t = c.getAttribute(\"data-gsel\"), i = sel.indexOf(t);",
  "        if (i >= 0) sel.splice(i, 1); else if (sel.length < 8) sel.push(t); else return;",
  "        tick(); var st = pn.scrollTop; document.getElementById(\"glista\").innerHTML = lista(); pn.scrollTop = st;",
  "        var b = pn.querySelector(\"[data-gok]\"); if (b) b.textContent = \"✅ Fatto (\" + sel.length + \")\";",
  "        return;",
  "      }",
  "      if (ev.target.closest(\"[data-gazz]\")) { sel = []; tick(); disegna(); return; }",
  "      if (ev.target.closest(\"[data-gok]\")) { S.gf.scelti = sel; S.gf.chi = sel.length ? \"scelti\" : \"top5\"; salvaGf(); tick(); chiudi(); rigrafici(); }",
  "    };",
  "    disegna();",
  "  }",
  "",
  "  /* ---------- scheda Regole ---------- */",
  "  function viewRegole() {",
  "    var r = S.regole || (S.home && S.home.regole);",
  "    if (!r) { view.innerHTML = skel(); return; }",
  "    if (!r.elenco.length) { view.innerHTML = '<div class=\"empty\">📜<br>Nessuna regola impostata.</div>'; return; }",
  "    var nome = (S.home && S.home.utente && S.home.utente.nome) || S.nome || \"\";",
  "    var o = '<div class=\"hero center\"><div class=\"hsub\" style=\"margin:0 0 8px\">' + (nome ? \"Ciao \" + e(nome) + \" 👋 \" : \"\") + 'Benvenuto nel clan! Prima di tutto leggi le regole:</div><div class=\"hname\">📜 ' + e(r.titolo) + '</div><div class=\"hsub\">' + e(r.motto) + '</div></div>';",
  "    r.elenco.forEach(function (x, i) {",
  "      o += '<div class=\"regola\"><div class=\"rn\">' + (i + 1) + '</div><div class=\"mid\"><div class=\"nm\">' + e(x.e + \" \" + x.t) + '</div><div class=\"rd\">' + e(x.d) + '</div></div></div>';",
  "    });",
  "    o += '<div class=\"center\" style=\"font-weight:800;color:var(--gold);margin:18px 0 6px;letter-spacing:.1em;text-transform:uppercase\">👑 ' + e(r.chiusura) + ' 👑</div>';",
  "    o += '<button class=\"btn\" data-vai=\"clan\">✅ Ho letto, vai al clan</button>';",
  "    view.innerHTML = o;",
  "  }",
  "",
  "  /* ---------- scheda Io ---------- */",
  "  function viewIo() {",
  "    var h = S.home;",
  "    if (h.io && (!S.ioScelto || S.ioScelto === h.io)) {",
  "      S.ioScelto = null;",
  "      view.innerHTML = skel();",
  "      api(\"/api/player?tag=\" + encodeURIComponent(h.io)).then(function (p) {",
  "        view.innerHTML = '<div class=\"card\">' + schedaGiocatore(p, true) + \"</div>\";",
  "        bindScheda(p);",
  "      }).catch(function (x) {",
  "        view.innerHTML = errore(x.message) + '<button class=\"btn s\" id=\"altro\">Scegli un altro profilo</button>';",
  "        document.getElementById(\"altro\").onclick = function () { S.home.io = null; render(); };",
  "      });",
  "      return;",
  "    }",
  "    // dopo aver scelto il nome serve il token API del gioco: nessuno può spacciarsi per un altro",
  "    var scelto = S.ioScelto || h.ioVecchio || null, ms = scelto && h.membri.filter(function (m) { return m.tag === scelto; })[0];",
  "    if (ms) {",
  "      view.innerHTML = '<div class=\"card\"><h3>🔐 Conferma che sei ' + e(ms.nome) + '</h3><div class=\"muted\" style=\"margin:4px 0 8px\">' + e(ms.tag) + \" · M\" + ms.th + (h.ioVecchio === scelto && !S.ioScelto ? \" · eri collegato senza verifica: confermalo una volta.\" : \"\") + \"</div>\" +",
  "        '<div style=\"font-size:14px;line-height:1.5\">Per sicurezza ogni profilo si collega con il <b>token API</b> del gioco, così nessuno può spacciarsi per un altro.</div>' +",
  "        '<div class=\"muted\" style=\"font-size:13px;margin-top:8px\">1. Clash of Clans → ⚙️ Impostazioni → Altre impostazioni → <b>Token API</b> → Mostra<br>2. Copialo e incollalo qui subito: dura pochi minuti. Basta farlo una volta.</div>' +",
  "        '<input class=\"q\" id=\"iotok\" placeholder=\"Token API\" autocomplete=\"off\" autocapitalize=\"off\" spellcheck=\"false\"><button class=\"btn\" id=\"ioverifica\">✅ Verifica e collega</button><button class=\"btn s\" id=\"iocambia\">Non sono io, scegli un altro nome</button><div id=\"iomsg\" class=\"center\" style=\"margin-top:10px;font-weight:700\"></div></div>';",
  "      return;",
  "    }",
  "    var o = '<div class=\"card\"><h3>🙋 Chi sei?</h3><div class=\"muted\" style=\"margin:4px 0 8px\">Scegli il tuo nome tra i membri del clan. Poi ti chiederò il token API del gioco per confermare che sei tu.</div><input class=\"q\" id=\"cerca\" placeholder=\"Cerca il tuo nome…\" autocomplete=\"off\"><div id=\"lista\"></div></div>';",
  "    view.innerHTML = o;",
  "    function lista(q) {",
  "      q = (q || \"\").toLowerCase();",
  "      var l = h.membri.filter(function (m) { return !q || m.nome.toLowerCase().indexOf(q) >= 0; }).slice(0, 12);",
  "      document.getElementById(\"lista\").innerHTML = l.map(function (m) { return '<div class=\"row\" data-me=\"' + e(m.tag) + '\"><div class=\"mid\"><div class=\"nm\">' + e(m.nome) + '</div><div class=\"sub\">' + e(m.tag) + \" · M\" + m.th + '</div></div><span class=\"pill l\">Sono io</span></div>'; }).join(\"\") || '<div class=\"empty\">Nessun membro trovato.</div>';",
  "    }",
  "    lista(\"\");",
  "    document.getElementById(\"cerca\").addEventListener(\"input\", function (ev) { lista(ev.target.value); });",
  "  }",
  "  function collega(tag, token, cb, err) {",
  "    api(\"/api/collega\", { method: \"POST\", headers: { \"content-type\": \"application/json\" }, body: JSON.stringify({ tag: tag, token: token }) })",
  "      .then(function (r) { S.home.io = r.tag; S.home.ioVecchio = null; S.ioScelto = null; S.io = null; S.tac = null; S.scudi = null; tick(); cb && cb(r); })",
  "      .catch(function (x) { err && err(x); });",
  "  }",
  "  // Dal profilo di un giocatore: \"Sono io\" porta alla scheda Io per la conferma con il token",
  "  function sceltaIo(tag) { S.ioScelto = tag; S.tab = \"io\"; chiudi(); render(); window.scrollTo(0, 0); }",
  "",
  "  /* ---------- scheda giocatore (foglio e scheda Io) ---------- */",
  "  function schedaGiocatore(p, mio) {",
  "    var d = p.d, r = p.rush, o = \"\";",
  "    o += '<div class=\"ph\"><div class=\"th\"><small>MUN.</small><b>' + p.th + '</b></div><div class=\"mid\"><h2 style=\"font-size:22px\">' + e(p.nome) + '</h2><div class=\"muted\">' + e(p.tag) + (RUOLI[p.ruolo] ? \" · \" + RUOLI[p.ruolo] : \"\") + \"</div>\" + '<div class=\"muted\">' + (p.lega ? e(p.lega) + \" · \" : \"\") + \"Livello \" + d.livello + \"</div></div></div>\";",
  "    var mm = S.home && S.home.membri.filter(function (x) { return x.tag === p.tag; })[0];",
  "    if (mm && mm.dal) o += '<div class=\"muted\" style=\"margin-top:8px;font-size:13.5px\">📅 ' + (mm.stima ? \"Nel clan almeno dal \" + dataLunga(mm.dal) : \"Entrato il \" + dataLunga(mm.dal)) + (mm.volte > 1 ? \" · 🔁 rientrato \" + volteTxt(mm.volte - 1) : \"\") + \"</div>\";",
  "    o += '<div class=\"center\" style=\"margin:14px 0 4px\"><span class=\"pill l\" style=\"font-size:13px;padding:4px 12px\">' + e(d.titolo) + \"</span><div class=\\\"muted\\\" style=\\\"font-size:13px;margin-top:6px\\\">\" + e(d.frase) + \"</div></div>\";",
  "    o += '<div class=\"grid\"><div class=\"stat\"><b>' + (p.legaIcona ? '<img class=\"lgi\" src=\"' + e(p.legaIcona) + '\" alt=\"\" onerror=\"this.remove()\">' : \"\") + n(p.trofei) + '</b><span>Trofei · record ' + n(p.record) + '</span></div><div class=\"stat\"><b>' + n(p.stelleGuerra) + '</b><span>Stelle di guerra</span></div><div class=\"stat\"><b>' + n(p.don) + '</b><span>Donate · ricevute ' + n(p.ric) + '</span></div><div class=\"stat\"><b>' + n(p.attVinti) + '</b><span>Attacchi vinti · difese ' + n(p.difVinte) + \"</span></div></div>\";",
  "    o += '<div class=\"sec\">Il villaggio</div><div style=\"display:flex;gap:14px;align-items:center\"><div>' + ring(d.completamento) + '</div><div class=\"mid\"><div style=\"font-weight:800\">' + e(r.verdetto.replace(/^[^\\wÀ-ÿ]+/, \"\")) + '</div><div class=\"muted\" style=\"font-size:13px;margin-top:4px\">' + (r.mancaPrec ? \"Mancano \" + r.mancaPrec + \" livelli eroe per il Municipio precedente. \" : \"\") + (r.mancaOra ? r.mancaOra + \" per maxare questo.\" : \"\") + \"</div></div></div>\";",
  "    r.eroi.forEach(function (x) {",
  "      if (!x.cap) { o += '<div class=\"hrow\"><div class=\"l\"><span>' + e(x.nome) + \"</span><span>\" + x.livello + \"</span></div></div>\"; return; }",
  "      var pieno = x.livello >= x.cap, f = Math.min(100, Math.round((x.livello / (x.cap || 1)) * 100));",
  "      o += '<div class=\"hrow\"><div class=\"l\"><span>' + e(x.nome) + '</span><span style=\"color:' + (pieno ? \"var(--ok)\" : \"var(--gold)\") + '\">' + x.livello + \"/\" + x.cap + '</span></div><div class=\"bar\" style=\"height:9px\"><i style=\"width:' + f + \"%;\" + (pieno ? \"background:var(--ok)\" : \"\") + '\"></i></div></div>';",
  "    });",
  "    o += '<div class=\"muted\" style=\"font-size:12.5px;margin-top:8px\">🔬 Laboratorio ' + Math.round(r.lab) + \"% del massimo\" + (r.equip ? \" · 🛠️ Equipaggiamento \" + Math.round(r.equip) + \"%\" : \"\") + \"</div>\";",
  "    if (r.priorita.length) o += '<div class=\"muted\" style=\"font-size:12.5px;margin-top:4px\">Più indietro: ' + r.priorita.slice(0, 3).map(function (u) { return e(u.n) + \" \" + u.l + \"/\" + u.m; }).join(\" · \") + \"</div>\";",
  "    if (p.serie.g.length > 1) {",
  "      o += '<div class=\"sec\">Trofei nel tempo</div>' + lineChart([{ n: \"Trofei\", v: p.serie.tr, c: \"#ffd23f\" }], p.serie.g, { area: true });",
  "      o += '<div class=\"sec\">Donazioni nel tempo</div>' + lineChart([{ n: \"Donazioni\", v: p.serie.don, c: \"#5cc8ff\" }], p.serie.g, { area: true });",
  "    }",
  "    if (d.carriera.length) {",
  "      o += '<div class=\"sec\">In carriera</div><div class=\"tiles\">' + d.carriera.slice(0, 6).map(function (x) { return '<div class=\"stat\"><b>' + cp(x.valore) + \"</b><span>\" + x.emoji + \" \" + e(x.etichetta) + \"</span></div>\"; }).join(\"\") + \"</div>\";",
  "    }",
  "    if (p.guerre.length) {",
  "      o += '<div class=\"sec\">Ultime guerre</div>' + p.guerre.slice().reverse().slice(0, 6).map(function (g) {",
  "        return '<div style=\"display:flex;justify-content:space-between;padding:6px 0;border-bottom:1px solid var(--line)\"><span>' + (g.tipo === \"cwl\" ? \"🎖️\" : \"⚔️\") + \" \" + e(g.avv) + ' <span class=\"muted\">' + dt(g.fine) + '</span></span><span>' + stelle(Math.min(3, g.f ? Math.round(g.s / g.f) : 0), 3) + ' <span class=\"muted\">' + g.f + \"/\" + g.d + \"</span></span></div>\";",
  "      }).join(\"\");",
  "    }",
  "    o += '<a class=\"btn\" href=\"https://link.clashofclans.com/it?action=OpenPlayerProfile&tag=' + encodeURIComponent(p.tag) + '\" target=\"_blank\">Apri nel gioco</a>';",
  "    if (!mio) o += '<button class=\"btn s\" id=\"soio\">Sono io</button>';",
  "    else o += '<button class=\"btn s\" id=\"cambia\">Non sono io, cambia profilo</button>';",
  "    return o;",
  "  }",
  "  function bindScheda(p) {",
  "    var a = document.getElementById(\"soio\"), b = document.getElementById(\"cambia\");",
  "    if (a) a.onclick = function () { sceltaIo(p.tag); };",
  "    if (b) b.onclick = function () { S.home.io = null; S.home.ioVecchio = null; S.ioScelto = null; render(); };",
  "  }",
  "  function apriGiocatore(tag) {",
  "    var sh = document.getElementById(\"sheet\"), pn = document.getElementById(\"panel\");",
  "    pn.innerHTML = '<div class=\"grab\"></div>' + skel();",
  "    sh.classList.add(\"open\"); pn.scrollTop = 0; tick();",
  "    try { tg.BackButton.show(); } catch (x) {}",
  "    api(\"/api/player?tag=\" + encodeURIComponent(tag)).then(function (p) {",
  "      pn.innerHTML = '<div class=\"grab\"></div>' + schedaGiocatore(p, false);",
  "      bindScheda(p);",
  "    }).catch(function (x) { pn.innerHTML = '<div class=\"grab\"></div>' + errore(x.message); });",
  "  }",
  "  function apriMovimenti() {",
  "    var sh = document.getElementById(\"sheet\"), pn = document.getElementById(\"panel\");",
  "    pn.onclick = null;",
  "    pn.innerHTML = '<div class=\"grab\"></div>' + skel();",
  "    sh.classList.add(\"open\"); pn.scrollTop = 0; tick();",
  "    try { tg.BackButton.show(); } catch (x) {}",
  "    function mostra(d) {",
  "      var IC = { \"in\": [\"👋\", \"è entrato\"], out: [\"🚪\", \"è uscito\"], rientro: [\"🔁\", \"è rientrato\"] };",
  "      var o = '<div class=\"grab\"></div><h2 style=\"font-size:20px\">📒 Movimenti del clan</h2>';",
  "      if (!d.haKv) { pn.innerHTML = o + '<div class=\"empty\">🗄️<br>Per il registro serve lo spazio KV <b>STORICO</b>.<br>Le istruzioni sono in cima al codice del bot.</div>'; return; }",
  "      if (!d.avviato) { pn.innerHTML = o + '<div class=\"empty\">⏳<br>Il registro parte al prossimo passaggio del bot (entro 5 minuti).</div>'; return; }",
  "      function conta(t) { return d.log.filter(function (x) { return x.tipo === t; }).length; }",
  "      o += '<div class=\"grid\"><div class=\"stat\"><b style=\"color:var(--ok)\">' + (conta(\"in\") + conta(\"rientro\")) + '</b><span>👋 Entrati (di sempre)</span></div><div class=\"stat\"><b style=\"color:var(--bad)\">' + conta(\"out\") + '</b><span>🚪 Usciti (di sempre)</span></div></div>';",
  "      if (!d.log.length) o += '<div class=\"sec\">Movimenti</div><div class=\"empty\" style=\"padding:18px 10px\">Nessun movimento registrato.</div>';",
  "      // tutti i movimenti, divisi per mese; se sono tanti ne mostra 60 alla volta",
  "      var mese = \"\", visti = pn._quanti || 60;",
  "      d.log.slice(0, visti).forEach(function (x) {",
  "        var ic = IC[x.tipo] || [\"•\", \"\"], m = new Date(x.t).toLocaleDateString(\"it-IT\", { month: \"long\", year: \"numeric\" });",
  "        if (m !== mese) { mese = m; o += '<div class=\"sec\">' + e(m) + \"</div>\"; }",
  "        o += '<div class=\"row\" style=\"cursor:default\"><div class=\"rk m\">' + ic[0] + '</div><div class=\"mid\"><div class=\"nm\">' + e(x.n) + '</div><div class=\"sub\">' + ic[1] + \" · \" + dataOra(x.t) + \"</div></div></div>\";",
  "      });",
  "      if (d.log.length > visti) o += '<button class=\"btn s\" id=\"altri\">Mostra altri (' + (d.log.length - visti) + \")</button>\";",
  "      o += '<div class=\"sec\">Chi è rientrato</div>';",
  "      if (!d.rientrati.length) o += '<div class=\"empty\" style=\"padding:18px 10px\">Nessuno è uscito e rientrato.</div>';",
  "      d.rientrati.forEach(function (x) {",
  "        o += '<div class=\"row\" style=\"cursor:default\"><div class=\"rk m\">🔁</div><div class=\"mid\"><div class=\"nm\">' + e(x.nome) + '</div><div class=\"sub\">rientrato ' + volteTxt(x.volte) + \" · \" + (x.uscito ? \"ora fuori dal clan (uscito il \" + dataLunga(x.uscito) + \")\" : \"ultimo ingresso il \" + dataLunga(x.dal)) + \"</div></div></div>\";",
  "      });",
  "      o += '<div class=\"muted center\" style=\"font-size:12px;margin-top:14px\">Il registro è partito il ' + dataLunga(d.avviato) + \": i movimenti di prima non si possono recuperare. Il bot controlla ogni 5 minuti.</div>\";",
  "      pn.innerHTML = o;",
  "    }",
  "    pn._quanti = 60;",
  "    var dati = null;",
  "    pn.onclick = function (ev) { if (ev.target.id === \"altri\" && dati) { var st = pn.scrollTop; pn._quanti += 100; mostra(dati); pn.scrollTop = st; } };",
  "    api(\"/api/movimenti\").then(function (d) { dati = d; mostra(d);",
  "    }).catch(function (x) { pn.innerHTML = '<div class=\"grab\"></div>' + errore(x.message); });",
  "  }",
  "  function apriAttacco(pos) {",
  "    var sh = document.getElementById(\"sheet\"), pn = document.getElementById(\"panel\");",
  "    pn.innerHTML = '<div class=\"grab\"></div>' + skel();",
  "    sh.classList.add(\"open\"); pn.scrollTop = 0; tick();",
  "    try { tg.BackButton.show(); } catch (x) {}",
  "    api(\"/api/attacco?b=\" + pos).then(function (r) {",
  "      var o = '<div class=\"grab\"></div><h2 style=\"font-size:20px\">🤖 Attacco con IA</h2>';",
  "      o += '<div class=\"muted\" style=\"margin-top:4px\">Base n.' + pos + '. Il bot non vede la base: copia il testo, incollalo in una chat con IA e allega lo screenshot.</div>';",
  "      o += '<div class=\"muted\" style=\"margin-top:8px\">1. Copia il testo &nbsp; 2. Incolla e allega lo screenshot della base nemica sulla chat di telegram &nbsp; 3. tagga @Francesco (~KRONOS~) e poi ci pensa lui ...MINGHIA </div>';",
  "      o += '<pre class=\"ctx\" id=\"ctx\">' + e(r.testo) + \"</pre>\";",
  "      o += '<button class=\"btn\" id=\"copia\">📋 Copia il testo</button>';",
  "      o += '<div class=\"muted center\" style=\"font-size:12px;margin-top:10px\">Trappole nascoste e truppe nel Castello nemico non si vedono: tieni un piano di riserva.</div>';",
  "      pn.innerHTML = o;",
  "      document.getElementById(\"copia\").onclick = function () {",
  "        var b = this, ok = function () { b.textContent = \"✅ Copiato!\"; tick(); };",
  "        function vecchio() {",
  "          var rg = document.createRange(), el = document.getElementById(\"ctx\"); rg.selectNodeContents(el);",
  "          var se = window.getSelection(); se.removeAllRanges(); se.addRange(rg);",
  "          try { if (document.execCommand(\"copy\")) ok(); else b.textContent = \"Seleziona il testo e copialo\"; } catch (x) { b.textContent = \"Seleziona il testo e copialo\"; }",
  "        }",
  "        if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(r.testo).then(ok, vecchio); else vecchio();",
  "      };",
  "    }).catch(function (x) { pn.innerHTML = '<div class=\"grab\"></div>' + errore(x.message); });",
  "  }",
  "  function chiudi() { fermaReplay(); document.getElementById(\"panel\").classList.remove(\"full\"); document.getElementById(\"sheet\").classList.remove(\"open\"); var pn = document.getElementById(\"panel\"); pn.onclick = null; pn.oninput = null; pn.onchange = null; try { tg.BackButton.hide(); } catch (x) {} }",
  "",
  "  /* ---------- scheda Scudi ---------- */",
  "  var FS = [[\"tutti\", \"Tutti\"], [\"male\", \"⚠️ Da sistemare\"], [\"in\", \"🟢 Verdi\"], [\"out\", \"🔴 Rossi\"]];",
  "  var REG = { libero: \"libero\", verde: \"🟢 verde\", rosso: \"🔴 rosso\" };",
  "  function caricaScudi() {",
  "    api(\"/api/scudi\").then(function (d) { S.scudi = d; if (S.tab === \"scudi\") viewScudi(); }).catch(function (x) { if (S.tab === \"scudi\") view.innerHTML = errore(x.message); });",
  "  }",
  "  function conProblemi(d) {",
  "    var g = S.home && S.home.guerra, inG = {};",
  "    if (g && g.stato !== \"warEnded\") g.membri.forEach(function (m) { inG[m.tag] = 1; });",
  "    return d.membri.map(function (m) {",
  "      var p = m.problemi.slice();",
  "      if (inG[m.tag] && m.w === \"out\") p.push(\"È nella guerra in corso ma ha lo scudo rosso\");",
  "      return Object.assign({}, m, { p: p });",
  "    });",
  "  }",
  "  function viewScudi() {",
  "    var d = S.scudi;",
  "    if (!d) { view.innerHTML = skel(); return; }",
  "    var l = conProblemi(d);",
  "    function conta(f) { return l.filter(f).length; }",
  "    var verdi = conta(function (m) { return m.w === \"in\"; }), rossi = conta(function (m) { return m.w === \"out\"; });",
  "    var male = conta(function (m) { return m.p.length; }), ignoti = conta(function (m) { return !m.w; });",
  "    var o = '<div class=\"hero\"><div class=\"hname\" style=\"font-size:22px\">🛡️ Scudi di guerra</div><div class=\"hsub\">Chi è disponibile per la guerra e chi non rispetta le regole</div>';",
  "    o += '<div class=\"grid\"><div class=\"stat\"><b style=\"color:var(--ok)\">' + verdi + '</b><span>🟢 Verdi · disponibili</span></div><div class=\"stat\"><b style=\"color:var(--bad)\">' + rossi + '</b><span>🔴 Rossi · non disponibili</span></div>';",
  "    o += '<div class=\"stat\"><b' + (male ? ' style=\"color:var(--bad)\"' : \"\") + \">\" + male + '</b><span>⚠️ Da sistemare</span></div><div class=\"stat\"><b>' + (l.length - male) + \"</b><span>✅ In regola\" + (ignoti ? \" · \" + ignoti + \" non letti\" : \"\") + \"</span></div></div></div>\";",
  "    var rg = d.regole, ecc = d.ths.filter(function (t) { return rg.th[t]; }).map(function (t) { return \"M\" + t + \" \" + REG[rg.th[t]]; });",
  "    var imp = rg.dal ? \"Dal M\" + rg.dal.th + \" in poi \" + REG[rg.dal.v] + (ecc.length ? \" · eccezioni: \" + ecc.join(\", \") : \"\") : ecc.length ? ecc.join(\" · \") : \"Nessuna regola: scudo libero per tutti\";",
  "    var npers = Object.keys(rg.gioc || {}).length;",
  "    if (npers) imp += \" · 👤 \" + npers + (npers === 1 ? \" giocatore con scudo deciso a parte\" : \" giocatori con scudo deciso a parte\");",
  "    o += '<div class=\"card\" style=\"display:flex;justify-content:space-between;align-items:center;gap:10px\"><div class=\"mid\"><div class=\"nm\">📋 Regole</div><div class=\"sub\" style=\"white-space:normal\">' + e(imp) + \" · attacchi saltati: ultimi \" + d.regole.giorni + ' giorni</div></div><button class=\"mini\" data-imp=\"1\">⚙️ Imposta</button></div>';",
  "    o += '<div class=\"chips\">' + FS.map(function (x) { return '<button class=\"chip' + (S.fs === x[0] ? \" on\" : \"\") + '\" data-fs=\"' + x[0] + '\">' + x[1] + \"</button>\"; }).join(\"\") + \"</div>\";",
  "    var f = l.filter(function (m) { return S.fs === \"tutti\" || (S.fs === \"male\" ? m.p.length > 0 : m.w === S.fs); });",
  "    if (!f.length) o += '<div class=\"empty\">' + (S.fs === \"male\" ? \"✅<br>Tutti rispettano le regole!\" : \"Nessun membro.\") + \"</div>\";",
  "    f.forEach(function (m) {",
  "      var sc = m.w === \"in\" ? '<span class=\"pill ok\">verde</span>' : m.w === \"out\" ? '<span class=\"pill bad\">rosso</span>' : '<span class=\"pill\">?</span>';",
  "      var sub = \"M\" + m.th + \" · deve: \" + REG[m.deve] + (m.personale ? \" 👤\" : \"\") + (m.saltati ? \" · ⚔️ \" + m.saltati + (m.saltati === 1 ? \" saltato\" : \" saltati\") : \"\");",
  "      var ico = m.p.length ? \"⚠️\" : m.w === \"in\" ? \"🟢\" : m.w === \"out\" ? \"🔴\" : \"❔\";",
  "      o += '<div class=\"row\" data-tag=\"' + e(m.tag) + '\"><div class=\"rk m\">' + ico + '</div><div class=\"mid\"><div class=\"nm\">' + e(m.nome) + (RUOLI[m.ruolo] ? '<span class=\"pill l\">' + RUOLI[m.ruolo] + \"</span>\" : \"\") + '</div><div class=\"sub\">' + e(sub) + \"</div>\";",
  "      o += m.p.map(function (x) { return '<div class=\"rd\" style=\"color:var(--bad)\">• ' + e(x) + \"</div>\"; }).join(\"\") + '</div><div class=\"val\" style=\"min-width:56px\">' + sc + \"</div></div>\";",
  "    });",
  "    var date = d.membri.filter(function (m) { return m.agg; }).map(function (m) { return m.agg; });",
  "    var nota = date.length ? \"Lo scudo si legge dal profilo di ogni giocatore: il dato più vecchio è di \" + dur(Date.now() - Math.min.apply(null, date)) + \" fa.\" : \"\";",
  "    if (!d.haKv) nota += \" Senza lo spazio KV STORICO non conto gli attacchi saltati.\";",
  "    else if (!d.haStorico) nota += \" Gli attacchi saltati si contano dalle guerre salvate: la prima arriverà a fine guerra.\";",
  "    o += '<div class=\"muted center\" style=\"font-size:12px;margin:14px 0\">' + e(nota) + \"</div>\";",
  "    view.innerHTML = o;",
  "  }",
  "  function apriImpScudi() {",
  "    var d = S.scudi, gs = d.gestore, vista = \"th\", r = { th: Object.assign({}, d.regole.th), gioc: Object.assign({}, d.regole.gioc || {}), dal: d.regole.dal ? Object.assign({}, d.regole.dal) : null, giorni: d.regole.giorni };",
  "    var sh = document.getElementById(\"sheet\"), pn = document.getElementById(\"panel\");",
  "    var OPZ = [[\"libero\", \"Libero\"], [\"verde\", \"🟢 Verde\"], [\"rosso\", \"🔴 Rosso\"]];",
  "    sh.classList.add(\"open\"); pn.scrollTop = 0; tick();",
  "    try { tg.BackButton.show(); } catch (x) {}",
  "    function bloccato() {",
  "      if (gs.motivo === \"kv\") return \"🗄️ Per salvare le regole serve lo spazio KV <b>STORICO</b> (istruzioni in cima al codice del bot).\";",
  "      if (gs.motivo === \"collega\") return \"🙋 Per cambiare le regole collega prima il tuo profilo dalla scheda <b>Io</b>. Possono farlo solo Capo, Co-capi e chi è autorizzato.\";",
  "      if (gs.motivo === \"ruolo\") return \"🔒 Solo Capo, Co-capi e chi è autorizzato possono cambiare le regole\" + (gs.nome ? \": \" + e(gs.nome) + \" è \" + (RUOLI[gs.ruolo] || \"Membro\") : \"\") + \".\";",
  "      return \"🔐 Sei <b>\" + e(gs.nome) + \"</b>\" + (RUOLI[gs.ruolo] ? \" (\" + RUOLI[gs.ruolo] + \")\" : \"\") + \". Per sicurezza conferma che il profilo è tuo con il <b>token API</b> del gioco:\" +",
  "        '<div class=\"muted\" style=\"font-size:13px;margin-top:6px\">Clash of Clans → ⚙️ Impostazioni → Altre impostazioni → Token API → Mostra. Copialo e incollalo qui subito: dura pochi minuti. Basta farlo una volta.</div>' +",
  "        '<input class=\"q\" id=\"tok\" placeholder=\"Token API\" autocomplete=\"off\"><button class=\"btn\" id=\"verifica\">✅ Verifica</button>';",
  "    }",
  "    function disegna(msg) {",
  "      var off = gs.puo ? \"\" : \" disabled\";",
  "      var o = '<div class=\"grab\"></div><h2 style=\"font-size:20px\">⚙️ Regole degli scudi</h2>';",
  "      o += '<div class=\"muted\" style=\"margin-top:4px\">Scegli lo scudo per Municipio oppure per singolo giocatore. Chi non rispetta la regola finisce tra «Da sistemare» e nel comando /scudi.</div>';",
  "      if (!gs.puo) o += '<div class=\"card\" style=\"border-color:var(--gold)\">' + bloccato() + \"</div>\";",
  "      function chip(on, attr, testo) { return '<button class=\"chip' + (on ? \" on\" : \"\") + '\" ' + attr + off + \">\" + testo + \"</button>\"; }",
  "      var asc = d.ths.slice().sort(function (a, b) { return a - b; });",
  "      var np = Object.keys(r.gioc).length;",
  "      o += '<div class=\"chips\" style=\"margin-top:10px\"><button class=\"chip' + (vista === \"th\" ? \" on\" : \"\") + '\" data-vista=\"th\">🏰 Per Municipio</button><button class=\"chip' + (vista === \"gioc\" ? \" on\" : \"\") + '\" data-vista=\"gioc\">👤 Per giocatore' + (np ? \" (\" + np + \")\" : \"\") + \"</button></div>\";",
  "      if (vista === \"gioc\") {",
  "        o += '<div class=\"muted\" style=\"font-size:13px\">Decidi lo scudo di un singolo giocatore: vale più della regola del suo Municipio. «Auto» segue il Municipio.</div>';",
  "        d.membri.slice().sort(function (a, b) { return b.th - a.th || a.nome.localeCompare(b.nome); }).forEach(function (m) {",
  "          var v = r.gioc[m.tag] || \"\", auto = r.th[m.th] || (r.dal && m.th >= r.dal.th ? r.dal.v : \"libero\");",
  "          var ora = m.w === \"in\" ? \"ora 🟢\" : m.w === \"out\" ? \"ora 🔴\" : \"ora ?\";",
  "          function b(val, testo) { return '<button class=\"' + (v === val ? \"on\" : \"\") + '\" data-pg=\"' + e(m.tag) + '\" data-v=\"' + val + '\"' + off + \">\" + testo + \"</button>\"; }",
  "          o += '<div class=\"row\" style=\"cursor:default;padding:9px 10px\"><div class=\"mid\"><div class=\"nm\">' + e(m.nome) + '</div><div class=\"sub\">M' + m.th + \" · \" + ora + \" · auto: \" + REG[auto] + '</div></div><div class=\"seg\">' + b(\"\", \"Auto\") + b(\"verde\", \"🟢\") + b(\"rosso\", \"🔴\") + \"</div></div>\";",
  "        });",
  "        if (gs.puo && np) o += '<button class=\"btn s\" id=\"azzera\">Riporta tutti su «Auto»</button>';",
  "      } else {",
  "      o += '<div class=\"sec\">Regola generale</div><div class=\"muted\" style=\"font-size:13px\">Dal Municipio… in poi (vale anche per i Municipi più alti che arriveranno):</div>';",
  "      o += '<div class=\"chips\">' + chip(!r.dal, 'data-dal=\"0\"', \"Nessuna\") + asc.map(function (t) { return chip(r.dal && r.dal.th === t, 'data-dal=\"' + t + '\"', \"Dal \" + t + \" in poi\"); }).join(\"\") + \"</div>\";",
  "      if (r.dal) o += '<div class=\"chips\">' + chip(r.dal.v === \"verde\", 'data-dv=\"verde\"', \"🟢 Scudo verde\") + chip(r.dal.v === \"rosso\", 'data-dv=\"rosso\"', \"🔴 Scudo rosso\") + \"</div>\";",
  "      o += '<div class=\"sec\">Eccezioni per Municipio</div><div class=\"muted\" style=\"font-size:13px\">«Automatico» segue la regola generale.</div>';",
  "      d.ths.forEach(function (t) {",
  "        var v = r.th[t] || \"\", auto = r.dal && t >= r.dal.th ? REG[r.dal.v] : \"libero\";",
  "        o += '<div class=\"muted\" style=\"font-weight:700;margin-top:10px\">Municipio ' + t + '</div><div class=\"chips\">' + chip(!v, 'data-th=\"' + t + '\" data-v=\"\"', \"Automatico (\" + auto + \")\") + OPZ.map(function (x) { return chip(v === x[0], 'data-th=\"' + t + '\" data-v=\"' + x[0] + '\"', x[1]); }).join(\"\") + \"</div>\";",
  "      });",
  "      o += '<div class=\"sec\">Attacchi saltati con scudo verde</div><div class=\"muted\" style=\"font-size:13px\">Segnala chi ha lo scudo verde ma ha saltato attacchi negli ultimi:</div>';",
  "      o += '<div class=\"chips\">' + [7, 14, 30, 60].map(function (g) { return '<button class=\"chip' + (r.giorni === g ? \" on\" : \"\") + '\" data-gg=\"' + g + '\"' + off + \">\" + g + \" giorni</button>\"; }).join(\"\") + \"</div>\";",
  "      }",
  "      if (gs.puo) o += '<button class=\"btn\" id=\"salva\">💾 Salva le regole</button>';",
  "      if (msg) o += '<div class=\"center\" style=\"margin-top:10px;font-weight:700\">' + e(msg) + \"</div>\";",
  "      if (d.regole.da) o += '<div class=\"muted center\" style=\"font-size:12px;margin-top:10px\">Ultima modifica: ' + e(d.regole.da) + \" · \" + dt(d.regole.quando) + \"</div>\";",
  "      pn.innerHTML = o;",
  "    }",
  "    function invia(path, corpo) {",
  "      return api(path, { method: \"POST\", headers: { \"content-type\": \"application/json\" }, body: JSON.stringify(corpo) });",
  "    }",
  "    pn.onclick = function (ev) {",
  "      if (ev.target.id === \"verifica\") {",
  "        var tok = (document.getElementById(\"tok\").value || \"\").trim();",
  "        if (!tok) return;",
  "        ev.target.textContent = \"Verifico…\";",
  "        invia(\"/api/scudi/verifica\", { token: tok }).then(function (x) {",
  "          S.scudi = d = x; gs = x.gestore; tick();",
  "          disegna(gs.puo ? \"✅ Verificato! Ora puoi cambiare le regole.\" : \"⚠️ Profilo verificato, ma non sei Capo o Co-capo.\");",
  "        }).catch(function (x) { disegna(\"⚠️ \" + x.message); });",
  "        return;",
  "      }",
  "      var c = ev.target.closest(\"[data-vista]\");",
  "      if (c) { vista = c.getAttribute(\"data-vista\"); tick(); disegna(); pn.scrollTop = 0; return; }",
  "      if (!gs.puo) return;",
  "      c = ev.target.closest(\"[data-pg]\");",
  "      if (c) { if (c.getAttribute(\"data-v\")) r.gioc[c.getAttribute(\"data-pg\")] = c.getAttribute(\"data-v\"); else delete r.gioc[c.getAttribute(\"data-pg\")]; tick(); var st = pn.scrollTop; disegna(); pn.scrollTop = st; return; }",
  "      if (ev.target.id === \"azzera\") { r.gioc = {}; tick(); disegna(); return; }",
  "      c = ev.target.closest(\"[data-th]\");",
  "      if (c) { if (c.getAttribute(\"data-v\")) r.th[c.getAttribute(\"data-th\")] = c.getAttribute(\"data-v\"); else delete r.th[c.getAttribute(\"data-th\")]; tick(); disegna(); return; }",
  "      c = ev.target.closest(\"[data-dal]\");",
  "      if (c) { var n = Number(c.getAttribute(\"data-dal\")); r.dal = n ? { th: n, v: (r.dal && r.dal.v) || \"verde\" } : null; tick(); disegna(); return; }",
  "      c = ev.target.closest(\"[data-dv]\");",
  "      if (c) { r.dal.v = c.getAttribute(\"data-dv\"); tick(); disegna(); return; }",
  "      c = ev.target.closest(\"[data-gg]\");",
  "      if (c) { r.giorni = Number(c.getAttribute(\"data-gg\")); tick(); disegna(); return; }",
  "      if (ev.target.id === \"salva\") {",
  "        ev.target.textContent = \"Salvo…\";",
  "        invia(\"/api/scudi/regole\", r).then(function (x) {",
  "          S.scudi = d = x; gs = x.gestore; tick();",
  "          if (S.tab === \"scudi\") viewScudi();",
  "          disegna(\"✅ Regole salvate\");",
  "        }).catch(function (x) { disegna(\"⚠️ \" + x.message); });",
  "      }",
  "    };",
  "    disegna();",
  "  }",
  "",
  "  /* ---------- scheda Taccuino (solo Capo e Co-capi) ---------- */",
  "  var GRV = [\"lieve\", \"media\", \"grave\"], GICO = { lieve: \"🟡\", media: \"🟠\", grave: \"🔴\" };",
  "  var GRVP = [\"bravo\", \"ottimo\", \"eccezionale\"], GICOP = { bravo: \"🌟\", ottimo: \"🌟🌟\", eccezionale: \"🌟🌟🌟\" };",
  "  S.tf = \"dec\"; S.tpg = {};",
  "  // Gravità, icone, motivi e soglie del lato giusto: pos = merito (positivo), altrimenti richiamo",
  "  function lato(c, pos) {",
  "    return pos ? { chiavi: GRVP, ico: GICOP, grav: c.gravitaPos, motivi: c.motiviPos, soglie: c.soglieMerito }",
  "               : { chiavi: GRV, ico: GICO, grav: c.gravita, motivi: c.motivi, soglie: c.soglie };",
  "  }",
  "  // La scheda compare solo se il server dice che chi ha aperto l'app è Capo o Co-capo",
  "  function tabCapi() {",
  "    var c = S.home && S.home.capo, vis = !!(c && (c.puo || c.motivo === \"verifica\"));",
  "    var b = document.querySelector('#tabs [data-t=\"taccuino\"]');",
  "    if (vis && !b) {",
  "      b = document.createElement(\"button\");",
  "      b.setAttribute(\"data-t\", \"taccuino\");",
  "      b.innerHTML = \"<span>📓</span>Taccuino\";",
  "      var io = document.querySelector('#tabs [data-t=\"io\"]');",
  "      io.parentNode.insertBefore(b, io);",
  "    } else if (!vis && b) b.parentNode.removeChild(b);",
  "    if (!vis && S.tab === \"taccuino\") S.tab = \"clan\";",
  "  }",
  "  function caricaTac() {",
  "    return api(\"/api/taccuino\").then(function (d) { S.tac = d; if (S.tab === \"taccuino\") viewTac(); return d; })",
  "      .catch(function (x) { if (S.tab === \"taccuino\") view.innerHTML = errore(x.message); });",
  "  }",
  "  function postTac(path, corpo) {",
  "    return api(path, { method: \"POST\", headers: { \"content-type\": \"application/json\" }, body: JSON.stringify(corpo || {}) })",
  "      .then(function (d) { S.tac = d; if (S.tab === \"taccuino\") { var y = window.scrollY; viewTac(); window.scrollTo(0, y); } return d; });",
  "  }",
  "  function puntiTxt(p) { return Number(p) === 1 ? \"1 punto\" : p + \" punti\"; }",
  "  function aprePannello() {",
  "    var sh = document.getElementById(\"sheet\"), pn = document.getElementById(\"panel\");",
  "    pn.onclick = null; pn.oninput = null; pn.onchange = null; fermaReplay(); pn.classList.remove(\"full\");",
  "    sh.classList.add(\"open\"); pn.scrollTop = 0; tick();",
  "    try { tg.BackButton.show(); } catch (x) {}",
  "    return pn;",
  "  }",
  "  function bloccoTac(gs) {",
  "    if (gs.motivo === \"kv\") return \"🗄️ Il taccuino ha bisogno dello spazio KV <b>STORICO</b> (istruzioni in cima al codice del bot).\";",
  "    if (gs.motivo === \"collega\") return \"🙋 Collega prima il tuo profilo dalla scheda <b>Io</b>. Il taccuino è riservato a Capo e Co-capi.\";",
  "    if (gs.motivo === \"ruolo\") return \"🔒 Il taccuino è riservato a Capo e Co-capi.\";",
  "    return \"🔐 Sei <b>\" + e(gs.nome) + \"</b>\" + (RUOLI[gs.ruolo] ? \" (\" + RUOLI[gs.ruolo] + \")\" : \"\") + \". Il taccuino contiene note riservate: conferma che il profilo è tuo con il <b>token API</b> del gioco.\" +",
  "      '<div class=\"muted\" style=\"font-size:13px;margin-top:6px\">Clash of Clans → ⚙️ Impostazioni → Altre impostazioni → Token API → Mostra. Copialo e incollalo subito: dura pochi minuti. Basta farlo una volta.</div>' +",
  "      '<input class=\"q\" id=\"ttok\" placeholder=\"Token API\" autocomplete=\"off\"><button class=\"btn\" id=\"tverifica\">✅ Verifica</button><div id=\"tmsg\" class=\"center\" style=\"margin-top:8px;font-weight:700\"></div>';",
  "  }",
  "  function viewTac() {",
  "    var d = S.tac;",
  "    if (!d) { view.innerHTML = skel(); return; }",
  "    var testa = '<div class=\"hero\"><div class=\"hname\" style=\"font-size:22px\">📓 Taccuino dei capi</div><div class=\"hsub\">🔒 Visibile solo a Capo e Co-capi';",
  "    if (!d.gestore.puo) { view.innerHTML = testa + '</div></div><div class=\"card\">' + bloccoTac(d.gestore) + \"</div>\"; return; }",
  "    var sch = d.schede.slice();",
  "    var dec = sch.filter(function (x) { return x.daDecidere; }), pre = sch.filter(function (x) { return x.daPremiare; });",
  "    var conPunti = sch.filter(function (x) { return x.punti > 0 || x.merito > 0; });",
  "    var o = testa + \" · ⚠️ richiami e ⭐ merito contano separati</div>\";",
  "    o += '<div class=\"grid\"><div class=\"stat\"><b' + (dec.length ? ' style=\"color:var(--bad)\"' : \"\") + \">\" + dec.length + '</b><span>⚖️ Da decidere</span></div><div class=\"stat\"><b' + (pre.length ? ' style=\"color:var(--ok)\"' : \"\") + \">\" + pre.length + \"</b><span>🏆 Da premiare</span></div>\";",
  "    o += '<div class=\"stat\"><b' + (d.prop.length ? ' style=\"color:var(--gold)\"' : \"\") + \">\" + d.prop.length + '</b><span>🤖 Proposte del bot</span></div><div class=\"stat\"><b>' + conPunti.length + \"</b><span>📋 Con punti attivi</span></div></div></div>\";",
  "    o += '<div style=\"display:flex;gap:8px\"><button class=\"btn\" style=\"margin-top:0\" data-tnew=\"1\">➕ Nuova segnalazione</button><button class=\"btn s\" style=\"margin-top:0;width:auto;padding:13px 16px\" data-tconf=\"1\" aria-label=\"Impostazioni\">⚙️</button></div>';",
  "    var TF = [[\"dec\", \"⚖️ Da decidere (\" + dec.length + \")\"], [\"pre\", \"🏆 Da premiare (\" + pre.length + \")\"], [\"tutti\", \"📋 Con punti\"], [\"prop\", \"🤖 Proposte (\" + d.prop.length + \")\"], [\"storico\", \"📜 Decisioni\"]];",
  "    o += '<div class=\"chips\" style=\"margin-top:10px\">' + TF.map(function (x) { return '<button class=\"chip' + (S.tf === x[0] ? \" on\" : \"\") + '\" data-tf=\"' + x[0] + '\">' + x[1] + \"</button>\"; }).join(\"\") + \"</div>\";",
  "    if (S.tf === \"prop\") o += listaProposte(d);",
  "    else if (S.tf === \"storico\") o += listaDecisioni(d);",
  "    else {",
  "      var pos = S.tf === \"pre\";",
  "      var l = (S.tf === \"dec\" ? dec : pos ? pre : conPunti).sort(function (a, b) { return pos ? b.merito - a.merito : b.punti - a.punti || b.merito - a.merito || a.n.localeCompare(b.n); });",
  "      if (!l.length) o += '<div class=\"empty\">' + (S.tf === \"dec\" ? \"✅<br>Nessuno da decidere.\" : pos ? \"🏆<br>Nessuno da premiare per ora.\" : \"📓<br>Nessun membro ha punti attivi.\") + \"</div>\";",
  "      l.forEach(function (x) { o += rigaTac(x, d, S.tf); });",
  "      if (S.tf === \"tutti\") {",
  "        var altri = d.membri.length - conPunti.filter(function (x) { return x.nelClan; }).length;",
  "        o += '<div class=\"muted center\" style=\"font-size:12px;margin:12px 0\">Gli altri ' + altri + \" membri non hanno punti attivi. Per segnalarne uno usa ➕.</div>\";",
  "      }",
  "    }",
  "    view.innerHTML = o;",
  "  }",
  "  function azioneMerito(d, a, ruolo) {",
  "    if (a === \"promuovi\") return ruolo === \"member\" ? \"⬆️ Promuovere ad Anziano\" : ruolo === \"admin\" ? \"⬆️ Promuovere a Co-capo\" : \"🏅 Menzione\";",
  "    if (a === \"vice\" && (ruolo === \"coLeader\" || ruolo === \"leader\")) return \"🏅 Menzione\";",
  "    return d.azioniMerito[a] || a;",
  "  }",
  "  function rigaTac(x, d, modo) {",
  "    var pos = modo === \"pre\", sub = x.th ? \"M\" + x.th + \" · \" : \"\", val, bar;",
  "    if (pos) {",
  "      sub += x.livelloM ? azioneMerito(d, x.livelloM.a, x.ruolo) : \"sotto le soglie\";",
  "      if (x.prossimaM) sub += \" · prossima: \" + x.prossimaM.p;",
  "      val = '<b style=\"color:var(--ok)\">' + x.merito + '</b><span class=\"muted\" style=\"font-size:11px\">⭐ merito</span>';",
  "      bar = Math.min(100, Math.round((x.merito / (x.prossimaM ? x.prossimaM.p : Math.max(x.merito, 1))) * 100));",
  "    } else if (modo === \"dec\") {",
  "      sub += (x.livello ? d.azioni[x.livello.a] : \"sotto le soglie\") + (x.prossima ? \" · prossima: \" + x.prossima.p + \" \" + d.azioni[x.prossima.a] : \"\");",
  "      val = \"<b>\" + x.punti + '</b><span class=\"muted\" style=\"font-size:11px\">⚠️ richiami</span>';",
  "      bar = Math.min(100, Math.round((x.punti / (x.prossima ? x.prossima.p : Math.max(x.punti, 1))) * 100));",
  "    } else {",
  "      sub += \"⚠️ \" + x.punti + (x.livello ? \" \" + d.azioni[x.livello.a] : \"\") + \" · ⭐ \" + x.merito + (x.livelloM ? \" \" + azioneMerito(d, x.livelloM.a, x.ruolo) : \"\");",
  "      val = '<b style=\"font-size:14px\">⚠️ ' + x.punti + '</b><b style=\"font-size:14px;color:var(--ok)\">⭐ ' + x.merito + \"</b>\";",
  "      bar = null;",
  "    }",
  "    var pill = !x.nelClan ? '<span class=\"pill\">fuori dal clan</span>' : RUOLI[x.ruolo] ? '<span class=\"pill l\">' + RUOLI[x.ruolo] + \"</span>\" : \"\";",
  "    var ico = x.daDecidere && !pos ? \"⚖️\" : x.daPremiare && modo !== \"dec\" ? \"🏆\" : \"📓\";",
  "    return '<div class=\"row\" data-tsch=\"' + e(x.tag) + '\"><div class=\"rk m\">' + ico + '</div><div class=\"mid\"><div class=\"nm\">' + e(x.n) + pill + '</div><div class=\"sub\" style=\"white-space:normal\">' + e(sub) + \"</div>\" + (bar == null ? \"\" : '<div class=\"bar\"><i style=\"width:' + bar + \"%\" + (pos ? \";background:var(--ok)\" : x.daDecidere ? \";background:var(--bad)\" : \"\") + '\"></i></div>') + '</div><div class=\"val\">' + val + \"</div></div>\";",
  "  }",
  "  function listaProposte(d) {",
  "    var accese = Object.keys(d.automatiche).filter(function (k) { return d.conf.auto[k].on; }).map(function (k) { return (d.automatiche[k].pos ? \"👍 \" : \"👎 \") + d.automatiche[k].n.toLowerCase(); });",
  "    if (!d.prop.length) return '<div class=\"empty\">🤖<br>Nessuna proposta in attesa.<br><span style=\"font-size:12px\">' + (accese.length ? \"Il bot controlla: \" + e(accese.join(\", \")) + \".\" : \"Le proposte automatiche sono spente (⚙️).\") + \"</span></div>\";",
  "    var o = '<div class=\"muted\" style=\"font-size:13px;margin:4px 2px 8px\">Il bot ha notato queste cose: confermale (puoi cambiare la gravità) o scartale.</div>';",
  "    d.prop.forEach(function (p) {",
  "      var L = lato(d.conf, p.pos), g = S.tpg[p.id] || p.g;",
  "      o += '<div class=\"card\" style=\"padding:13px 14px;margin:8px 0;border-left:4px solid ' + (p.pos ? \"var(--ok)\" : \"var(--bad)\") + '\"><div class=\"nm\" style=\"white-space:normal\">' + (p.pos ? \"👍 \" : \"👎 \") + e(p.motivo.e + \" \" + p.motivo.n) + ' · <span style=\"color:var(--gold)\">' + e(p.n) + '</span></div><div class=\"sub\" style=\"white-space:normal;margin-top:3px\">' + e(p.nota) + \" · \" + dataOra(p.t) + \"</div>\";",
  "      o += '<div class=\"chips\" style=\"margin-top:8px;flex-wrap:wrap\">' + L.chiavi.map(function (k) { return '<button class=\"chip' + (g === k ? \" on\" : \"\") + '\" data-tpg=\"' + p.id + '\" data-tgv=\"' + k + '\">' + L.ico[k] + \" \" + e(L.grav[k].n) + \" (\" + L.grav[k].p + \")</button>\"; }).join(\"\") + \"</div>\";",
  "      o += '<div style=\"display:flex;gap:8px\"><button class=\"btn\" style=\"margin-top:4px\" data-tpok=\"' + p.id + '\">✅ Conferma</button><button class=\"btn s\" style=\"margin-top:4px\" data-tpno=\"' + p.id + '\">❌ Scarta</button></div></div>';",
  "    });",
  "    return o;",
  "  }",
  "  function testoDecisione(y, d) {",
  "    if (y.pos) return d.esitiMerito[y.esito] + (y.annunciato ? \" · 📣 annunciato\" : \"\");",
  "    return y.esito === \"perdonato\" ? \"🤝 Perdonato\" : \"✅ Fatto: \" + d.azioni[y.a];",
  "  }",
  "  function rigaDecisione(y, d, inScheda, conferma) {",
  "    var titolo = inScheda ? testoDecisione(y, d) : y.n;",
  "    var sub = (inScheda ? \"\" : testoDecisione(y, d) + \" · \") + \"con \" + puntiTxt(y.punti) + (y.pos ? \" merito\" : \" richiami\") + \" · \" + y.da + \" · \" + dataOra(y.t);",
  "    return '<div class=\"row\"' + (inScheda ? ' style=\"cursor:default;align-items:flex-start\"' : ' data-tsch=\"' + e(y.tag) + '\"') + '><div class=\"rk m\">' + (y.pos ? \"🏆\" : y.esito === \"perdonato\" ? \"🤝\" : \"⚖️\") + '</div><div class=\"mid\"><div class=\"nm\" style=\"white-space:normal\">' + e(titolo) + '</div><div class=\"sub\" style=\"white-space:normal\">' + e(sub) + \"</div>\" + (y.messaggio ? '<div class=\"rd\">📣 «' + e(y.messaggio) + \"»</div>\" : \"\") + (y.nota ? '<div class=\"rd\">' + e(y.nota) + \"</div>\" : \"\") + \"</div>\" + (inScheda ? '<button class=\"mini\" style=\"margin-top:0\" data-tdel=\"' + y.id + '\">' + (conferma === y.id ? \"Elimina?\" : \"🗑\") + \"</button>\" : \"\") + \"</div>\";",
  "  }",
  "  function listaDecisioni(d) {",
  "    var tutte = [];",
  "    d.schede.forEach(function (x) { x.dec.forEach(function (y) { tutte.push(y); }); });",
  "    tutte.sort(function (a, b) { return b.t - a.t; });",
  "    if (!tutte.length) return '<div class=\"empty\">📜<br>Nessuna decisione registrata.</div>';",
  "    return tutte.slice(0, 200).map(function (y) { return rigaDecisione(y, d, false); }).join(\"\");",
  "  }",
  "  function apriSchedaTac(tag, msgIniziale) {",
  "    var pn = aprePannello(), conferma = null, annuncio = true;",
  "    function disegna(msg, alto) {",
  "      var d = S.tac, c = d.conf, x = d.schede.filter(function (y) { return y.tag === tag; })[0], m = d.membri.filter(function (y) { return y.tag === tag; })[0];",
  "      if (!x) x = { tag: tag, n: m ? m.nome : tag, seg: [], dec: [], punti: 0, merito: 0, livello: null, livelloM: null, prossima: c.soglie[0] || null, prossimaM: c.soglieMerito[0] || null, nelClan: !!m, ruolo: m && m.ruolo, th: m && m.th };",
  "      var o = '<div class=\"grab\"></div><h2 style=\"font-size:21px\">' + e(x.n) + '</h2><div class=\"muted\">' + e(tag) + (x.th ? \" · M\" + x.th : \"\") + (!x.nelClan ? \" · fuori dal clan\" : RUOLI[x.ruolo] ? \" · \" + RUOLI[x.ruolo] : \" · Membro\") + \"</div>\";",
  "      if (msg && alto) o += '<div class=\"card center\" style=\"margin:10px 0;font-weight:700;border-color:var(--ok)\">' + e(msg) + \"</div>\";",
  "      o += '<div class=\"grid\" style=\"margin-top:10px\"><div class=\"stat\"><b' + (x.daDecidere ? ' style=\"color:var(--bad)\"' : \"\") + \">⚠️ \" + x.punti + \"</b><span>Richiami · \" + e(x.livello ? d.azioni[x.livello.a] : x.prossima ? \"soglia a \" + x.prossima.p : \"nessuna soglia\") + '</span></div><div class=\"stat\"><b style=\"color:var(--ok)\">⭐ ' + x.merito + \"</b><span>Merito · \" + e(x.livelloM ? azioneMerito(d, x.livelloM.a, x.ruolo) : x.prossimaM ? \"soglia a \" + x.prossimaM.p : \"nessuna soglia\") + \"</span></div></div>\";",
  "      // decisione sul merito: il capo sceglie cosa ha fatto, e se annunciarlo nel gruppo",
  "      if (x.livelloM || x.merito > 0) {",
  "        var esiti = [\"menzione\", \"vice\", \"anziano\", \"nonancora\"];",
  "        var puoAnnunciare = d.haGruppo && (c.annunci.promozioni || c.annunci.menzioni);",
  "        o += '<div class=\"card\" style=\"border-color:' + (x.daPremiare ? \"var(--ok)\" : \"var(--line)\") + '\"><div class=\"nm\" style=\"white-space:normal\">' + (x.daPremiare ? \"🏆 Da premiare: \" + e(azioneMerito(d, x.livelloM.a, x.ruolo)) : \"⭐ Merito\") + '</div><div class=\"muted\" style=\"font-size:13px;margin-top:4px\">Se lo promuovi, fallo prima nel gioco e poi segna qui com\\'è andata.' + (c.azzera ? \" Dopo la decisione i punti merito ripartono da zero («Non ancora» no).\" : \"\") + \"</div>\";",
  "        if (puoAnnunciare) o += '<div class=\"frow\" style=\"justify-content:space-between\"><span>📣 Annuncia nel gruppo<br><span class=\"muted\" style=\"font-size:12px\">' + e(c.annunci.promozioni && c.annunci.menzioni ? \"promozioni e menzioni\" : c.annunci.promozioni ? \"solo le promozioni\" : \"solo le menzioni\") + \"</span></span>\" + '<button class=\"chip' + (annuncio ? \" on\" : \"\") + '\" style=\"flex:none\" data-tann=\"1\">' + (annuncio ? \"✅ Sì\" : \"No\") + \"</button></div>\";",
  "        if (puoAnnunciare && annuncio) o += '<textarea class=\"q\" id=\"tmsgpub\" rows=\"2\" placeholder=\"Messaggio nel gruppo (facoltativo, lo leggono tutti)\"></textarea>';",
  "        o += '<textarea class=\"q\" id=\"tpnota\" rows=\"2\" placeholder=\"Nota per i capi (facoltativa, resta qui)\"></textarea>';",
  "        o += '<div class=\"chips\" style=\"flex-wrap:wrap\">' + esiti.map(function (k) { return '<button class=\"chip' + (k !== \"nonancora\" ? \" on\" : \"\") + '\" data-tesito=\"' + k + '\">' + d.esitiMerito[k] + \"</button>\"; }).join(\"\") + \"</div></div>\";",
  "      }",
  "      if (x.livello) {",
  "        o += '<div class=\"card\" style=\"border-color:' + (x.daDecidere ? \"var(--bad)\" : \"var(--line)\") + '\"><div class=\"nm\" style=\"white-space:normal\">' + (x.daDecidere ? \"⚖️ Da decidere: \" : \"Ultima soglia: \") + e(d.azioni[x.livello.a]) + '</div><div class=\"muted\" style=\"font-size:13px;margin-top:4px\">Il bot non può agire nel gioco: fallo tu in Clash of Clans, poi segna qui com\\'è andata.' + (c.azzera ? \" Dopo la decisione i richiami ripartono da zero.\" : \"\") + \"</div>\";",
  "        o += '<textarea class=\"q\" id=\"tdnota\" rows=\"2\" placeholder=\"Nota sulla decisione (facoltativa)\"></textarea><div style=\"display:flex;gap:8px\"><button class=\"btn\" style=\"margin-top:0\" data-tdec=\"fatto\">✅ Fatto</button><button class=\"btn s\" style=\"margin-top:0\" data-tdec=\"perdonato\">🤝 Perdonato</button></div></div>';",
  "      }",
  "      o += '<div style=\"display:flex;gap:8px\"><button class=\"btn\" data-tnew=\"' + e(tag) + '\" data-tpos=\"1\">👍 Merito</button><button class=\"btn s\" data-tnew=\"' + e(tag) + '\" data-tpos=\"0\">👎 Richiamo</button></div>';",
  "      o += '<div class=\"sec\">Segnalazioni (' + x.seg.length + \")</div>\";",
  "      if (!x.seg.length) o += '<div class=\"empty\" style=\"padding:16px\">Nessuna segnalazione.</div>';",
  "      x.seg.forEach(function (s) {",
  "        var st = s.scaduta ? \"scaduta\" : s.azzerata ? \"azzerata dalla decisione\" : \"\";",
  "        var ico = s.pos ? GICOP[s.g] || \"🌟\" : GICO[s.g] || \"\";",
  "        o += '<div class=\"row\" style=\"cursor:default;align-items:flex-start;border-left:4px solid ' + (s.pos ? \"var(--ok)\" : \"var(--bad)\") + (st ? \";opacity:.55\" : \"\") + '\"><div class=\"rk m\">' + e(s.me) + '</div><div class=\"mid\"><div class=\"nm\" style=\"white-space:normal\">' + (s.pos ? \"👍 \" : \"👎 \") + e(s.mn) + '</div><div class=\"sub\" style=\"white-space:normal\">' + ico + \" \" + e((s.pos ? \"+\" : \"\") + puntiTxt(s.p) + \" · \" + dataOra(s.t) + \" · \" + s.da + (s.annunciato ? \" · 📣 annunciato\" : \"\") + (st ? \" · \" + st : \"\")) + \"</div>\" + (s.nota ? '<div class=\"rd\">' + e(s.nota) + \"</div>\" : \"\") + '</div><button class=\"mini\" style=\"margin-top:0\" data-tdel=\"' + s.id + '\">' + (conferma === s.id ? \"Elimina?\" : \"🗑\") + \"</button></div>\";",
  "      });",
  "      if (x.dec.length) {",
  "        o += '<div class=\"sec\">Decisioni</div>';",
  "        x.dec.forEach(function (y) { o += rigaDecisione(y, d, true, conferma); });",
  "      }",
  "      if (msg && !alto) o += '<div class=\"center\" style=\"margin-top:10px;font-weight:700\">' + e(msg) + \"</div>\";",
  "      pn.innerHTML = o;",
  "    }",
  "    function ridisegna(msg) { var st = pn.scrollTop; disegna(msg); pn.scrollTop = st; }",
  "    function valore(id) { var el = document.getElementById(id); return el ? el.value : \"\"; }",
  "    pn.onclick = function (ev) {",
  "      var c = ev.target.closest(\"[data-tdel]\");",
  "      if (c) {",
  "        var id = c.getAttribute(\"data-tdel\");",
  "        if (conferma !== id) { conferma = id; ridisegna(); return; }",
  "        conferma = null;",
  "        postTac(\"/api/taccuino/cancella\", { id: id }).then(function () { tick(); ridisegna(\"🗑 Eliminata\"); }).catch(function (x) { ridisegna(\"⚠️ \" + x.message); });",
  "        return;",
  "      }",
  "      if (ev.target.closest(\"[data-tann]\")) { annuncio = !annuncio; tick(); ridisegna(); return; }",
  "      c = ev.target.closest(\"[data-tesito]\");",
  "      if (c) {",
  "        var esito = c.getAttribute(\"data-tesito\");",
  "        c.textContent = \"Salvo…\";",
  "        postTac(\"/api/taccuino/decidi\", { tag: tag, pos: true, esito: esito, nota: valore(\"tpnota\"), messaggio: valore(\"tmsgpub\"), annuncio: annuncio && esito !== \"nonancora\" })",
  "          .then(function (r) { tick(); disegna(esito === \"nonancora\" ? \"⏳ Segnato: non ancora\" : r.annunciato ? \"✅ Registrato e annunciato nel gruppo 📣\" : \"✅ Registrato\"); })",
  "          .catch(function (x) { ridisegna(\"⚠️ \" + x.message); });",
  "        return;",
  "      }",
  "      c = ev.target.closest(\"[data-tdec]\");",
  "      if (c) {",
  "        c.textContent = \"Salvo…\";",
  "        postTac(\"/api/taccuino/decidi\", { tag: tag, esito: c.getAttribute(\"data-tdec\"), nota: valore(\"tdnota\") }).then(function () { tick(); disegna(\"✅ Decisione registrata\"); }).catch(function (x) { ridisegna(\"⚠️ \" + x.message); });",
  "        return;",
  "      }",
  "      c = ev.target.closest(\"[data-tnew]\");",
  "      if (c) apriNuovaTac(tag, c.getAttribute(\"data-tpos\") === \"1\");",
  "    };",
  "    disegna(msgIniziale, true);",
  "  }",
  "  function apriNuovaTac(tag, pos) {",
  "    var pn = aprePannello(), f = { tag: tag || \"\", pos: !!pos, mots: [], g: \"\", nota: \"\", q: \"\", ann: true, msg: \"\", premia: \"\" };",
  "    function listaMembri() {",
  "      var q = f.q.toLowerCase();",
  "      var l = S.tac.membri.filter(function (y) { return !q || y.nome.toLowerCase().indexOf(q) >= 0; }).sort(function (a, b) { return a.nome.localeCompare(b.nome); }).slice(0, 15);",
  "      return l.map(function (y) { return '<div class=\"row\" data-tsel=\"' + e(y.tag) + '\"><div class=\"mid\"><div class=\"nm\">' + e(y.nome) + '</div><div class=\"sub\">M' + y.th + (RUOLI[y.ruolo] ? \" · \" + RUOLI[y.ruolo] : \"\") + \"</div></div></div>\"; }).join(\"\") || '<div class=\"empty\" style=\"padding:14px\">Nessun membro trovato.</div>';",
  "    }",
  "    function disegna(msg) {",
  "      var d = S.tac, c = d.conf, L = lato(c, f.pos), o = '<div class=\"grab\"></div><h2 style=\"font-size:20px\">➕ Nuova segnalazione</h2>';",
  "      o += '<div class=\"chips\" style=\"margin-top:10px\"><button class=\"chip' + (!f.pos ? \" on\" : \"\") + '\" data-tlato=\"0\">👎 Richiamo</button><button class=\"chip' + (f.pos ? \" on\" : \"\") + '\" data-tlato=\"1\">👍 Merito</button></div>';",
  "      var m = d.membri.filter(function (y) { return y.tag === f.tag; })[0];",
  "      if (!m && f.tag) d.schede.forEach(function (y) { if (y.tag === f.tag) m = { tag: y.tag, nome: y.n, th: y.th, ruolo: null }; });",
  "      o += '<div class=\"sec\">Membro</div>';",
  "      if (m) o += '<div class=\"row\" style=\"cursor:default\"><div class=\"mid\"><div class=\"nm\">' + e(m.nome) + '</div><div class=\"sub\">' + e(m.tag) + (m.th ? \" · M\" + m.th : \"\") + (RUOLI[m.ruolo] ? \" · \" + RUOLI[m.ruolo] : m.ruolo === \"member\" ? \" · Membro\" : \"\") + '</div></div><button class=\"mini\" style=\"margin-top:0\" data-tcambia=\"1\">Cambia</button></div>';",
  "      else o += '<input class=\"q\" id=\"tcerca\" placeholder=\"Cerca il nome…\" autocomplete=\"off\" value=\"' + e(f.q) + '\"><div id=\"tlista\">' + listaMembri() + \"</div>\";",
  "      o += '<div class=\"sec\">' + (f.pos ? \"Motivazioni\" : \"Motivi\") + '</div><div class=\"muted\" style=\"font-size:12px;margin-bottom:4px\">Puoi sceglierne più di uno: ognuno conta come una segnalazione.</div><div class=\"chips\" style=\"flex-wrap:wrap\">' + L.motivi.map(function (x) { return '<button class=\"chip' + (f.mots.indexOf(x.id) >= 0 ? \" on\" : \"\") + '\" data-tmot=\"' + e(x.id) + '\">' + (f.mots.indexOf(x.id) >= 0 ? \"✓ \" : \"\") + e(x.e + \" \" + x.n) + \"</button>\"; }).join(\"\") + \"</div>\";",
  "      o += '<div class=\"sec\">' + (f.pos ? \"Quanto vale\" : \"Gravità\") + (f.mots.length > 1 ? \" (ciascuno)\" : \"\") + '</div><div class=\"chips\" style=\"flex-wrap:wrap\">' + L.chiavi.map(function (k) { return '<button class=\"chip' + (f.g === k ? \" on\" : \"\") + '\" data-tgrav=\"' + k + '\">' + L.ico[k] + \" \" + e(L.grav[k].n) + \" · \" + puntiTxt(L.grav[k].p) + \"</button>\"; }).join(\"\") + \"</div>\";",
  "      o += '<div class=\"sec\">Nota</div><textarea class=\"q\" id=\"tnota\" rows=\"3\" placeholder=\"' + (f.pos ? \"Cosa ha fatto di buono (facoltativa, resta tra i capi)\" : \"Scrivi i fatti: cosa è successo e quando (facoltativa)\") + '\">' + e(f.nota) + \"</textarea>\";",
  "      if (f.pos) {",
  "        // premia subito: menzione o promozione insieme ai meriti, con le motivazioni nell'annuncio",
  "        // tutte le opzioni sempre, qualunque sia il ruolo attuale",
  "        var esiti = [\"menzione\", \"vice\", \"anziano\"];",
  "        if (esiti.indexOf(f.premia) < 0) f.premia = \"\";",
  "        o += '<div class=\"sec\">Premia subito (facoltativo)</div><div class=\"muted\" style=\"font-size:12px;margin-bottom:4px\">Per dargli adesso una menzione o una promozione, insieme a questi meriti. Fallo anche nel gioco: il bot non può cambiare i ruoli.</div>';",
  "        o += '<div class=\"chips\" style=\"flex-wrap:wrap\"><button class=\"chip' + (!f.premia ? \" on\" : \"\") + '\" data-tprem=\"\">Solo merito</button>' + esiti.map(function (k) { return '<button class=\"chip' + (f.premia === k ? \" on\" : \"\") + '\" data-tprem=\"' + k + '\">' + d.esitiMerito[k] + \"</button>\"; }).join(\"\") + \"</div>\";",
  "        var annOk = d.haGruppo && (f.premia ? (f.premia === \"anziano\" || f.premia === \"vice\" ? c.annunci.promozioni : c.annunci.menzioni) : c.annunci.meriti);",
  "        if (annOk) {",
  "          o += '<div class=\"frow\" style=\"justify-content:space-between;margin-top:12px\"><span>📣 Annuncia nel gruppo<br><span class=\"muted\" style=\"font-size:12px\">' + (f.premia ? e(d.esitiMerito[f.premia]) + \" con le motivazioni\" : \"Nome e motivazioni\") + (f.ann ? \", più il messaggio qui sotto\" : \"\") + \". La nota resta qui.</span></span>\" + '<button class=\"chip' + (f.ann ? \" on\" : \"\") + '\" style=\"flex:none\" data-tfann=\"1\">' + (f.ann ? \"✅ Sì\" : \"No\") + \"</button></div>\";",
  "          if (f.ann) o += '<textarea class=\"q\" id=\"tmsgm\" rows=\"2\" placeholder=\"Messaggio nel gruppo (facoltativo, lo leggono tutti)\">' + e(f.msg) + \"</textarea>\";",
  "        } else o += '<div class=\"muted\" style=\"font-size:12px;margin-top:8px\">📣 Questo annuncio nel gruppo è spento (⚙️ Impostazioni).</div>';",
  "      }",
  "      var pronto = !!(m && f.mots.length && f.g);",
  "      if (pronto) {",
  "        var x = d.schede.filter(function (y) { return y.tag === f.tag; })[0], prima = x ? (f.pos ? x.merito : x.punti) : 0, dopo = prima + Number(L.grav[f.g].p) * f.mots.length;",
  "        var liv = L.soglie.filter(function (s) { return s.p <= dopo; }).pop(), livPrima = L.soglie.filter(function (s) { return s.p <= prima; }).pop();",
  "        var nomeLiv = liv ? (f.pos ? azioneMerito(d, liv.a, m.ruolo || (x && x.ruolo)) : d.azioni[liv.a]) : \"\";",
  "        o += '<div class=\"card center\" style=\"margin:10px 0\">' + (f.pos ? \"⭐ \" : \"⚠️ \") + puntiTxt(prima) + \" → <b>\" + puntiTxt(dopo) + \"</b>\" + (f.pos && f.premia ? '<div style=\"color:var(--ok);font-weight:800;margin-top:4px\">' + e(d.esitiMerito[f.premia]) + (c.azzera ? \", poi il merito riparte da zero\" : \"\") + \"</div>\" : liv && (!livPrima || liv.p > livPrima.p) ? '<div style=\"color:' + (f.pos ? \"var(--ok)\" : \"var(--bad)\") + ';font-weight:800;margin-top:4px\">Raggiunge la soglia: ' + e(nomeLiv) + \"</div>\" : \"\") + \"</div>\";",
  "      }",
  "      var etichetta = f.pos ? (f.premia ? { anziano: \"💾 Salva e promuovi ad Anziano\", vice: \"💾 Salva e promuovi a Co-capo\", menzione: \"💾 Salva e dai la menzione\" }[f.premia] : \"💾 Salva \" + (f.mots.length > 1 ? f.mots.length + \" meriti\" : \"merito\")) : \"💾 Salva \" + (f.mots.length > 1 ? f.mots.length + \" richiami\" : \"richiamo\");",
  "      o += '<button class=\"btn\" id=\"tsalva\"' + (pronto ? \"\" : ' style=\"opacity:.5\"') + \">\" + e(etichetta) + \"</button>\";",
  "      if (msg) o += '<div class=\"center\" style=\"margin-top:10px;font-weight:700\">' + e(msg) + \"</div>\";",
  "      pn.innerHTML = o;",
  "    }",
  "    function ridisegna() { var st = pn.scrollTop; disegna(); pn.scrollTop = st; }",
  "    pn.oninput = function (ev) {",
  "      if (ev.target.id === \"tcerca\") { f.q = ev.target.value; document.getElementById(\"tlista\").innerHTML = listaMembri(); }",
  "      if (ev.target.id === \"tnota\") f.nota = ev.target.value;",
  "      if (ev.target.id === \"tmsgm\") f.msg = ev.target.value;",
  "    };",
  "    pn.onclick = function (ev) {",
  "      if (ev.target.closest(\"[data-tfann]\")) { f.ann = !f.ann; tick(); ridisegna(); return; }",
  "      var c = ev.target.closest(\"[data-tprem]\");",
  "      if (c) { f.premia = c.getAttribute(\"data-tprem\"); tick(); ridisegna(); return; }",
  "      c = ev.target.closest(\"[data-tlato]\");",
  "      if (c) { var p = c.getAttribute(\"data-tlato\") === \"1\"; if (p !== f.pos) { f.pos = p; f.mots = []; f.g = \"\"; f.premia = \"\"; } tick(); ridisegna(); return; }",
  "      c = ev.target.closest(\"[data-tsel]\");",
  "      if (c) { f.tag = c.getAttribute(\"data-tsel\"); tick(); ridisegna(); return; }",
  "      if (ev.target.closest(\"[data-tcambia]\")) { f.tag = \"\"; f.q = \"\"; ridisegna(); return; }",
  "      c = ev.target.closest(\"[data-tmot]\");",
  "      if (c) {",
  "        var id = c.getAttribute(\"data-tmot\"), i = f.mots.indexOf(id);",
  "        if (i >= 0) f.mots.splice(i, 1); else f.mots.push(id);",
  "        if (!f.g && f.mots.length) { var mo = lato(S.tac.conf, f.pos).motivi.filter(function (x) { return x.id === f.mots[0]; })[0]; if (mo) f.g = mo.g; }",
  "        if (!f.mots.length) f.g = \"\";",
  "        tick(); ridisegna(); return;",
  "      }",
  "      c = ev.target.closest(\"[data-tgrav]\");",
  "      if (c) { f.g = c.getAttribute(\"data-tgrav\"); tick(); ridisegna(); return; }",
  "      if (ev.target.id === \"tsalva\") {",
  "        if (!f.tag || !f.mots.length || !f.g) { disegna(\"Scegli membro, almeno un motivo e \" + (f.pos ? \"quanto vale.\" : \"la gravità.\")); return; }",
  "        ev.target.textContent = \"Salvo…\";",
  "        var cf = S.tac.conf, annOk = S.tac.haGruppo && (f.premia ? (f.premia === \"anziano\" || f.premia === \"vice\" ? cf.annunci.promozioni : cf.annunci.menzioni) : cf.annunci.meriti);",
  "        var annuncio = !!(f.pos && f.ann && annOk), premia = f.pos ? f.premia : \"\";",
  "        postTac(\"/api/taccuino/segnala\", { tag: f.tag, mots: f.mots, g: f.g, nota: f.nota, annuncio: annuncio, messaggio: annuncio ? f.msg : \"\", premia: premia })",
  "          .then(function (r) {",
  "            tick();",
  "            var t = !f.pos ? \"👎 Richiamo salvato (lo vedono solo Capo e Co-capi)\" : premia ? \"🏆 \" + S.tac.esitiMerito[premia] + \" registrato\" + (r.annunciato ? \" e annunciato nel gruppo 📣\" : annuncio ? \" (l'annuncio non è partito: controlla TG_CHAT_ID)\" : \"\") : \"👍 Merito salvato\" + (r.annunciato ? \" e annunciato nel gruppo 📣\" : annuncio ? \" (l'annuncio non è partito: controlla TG_CHAT_ID)\" : \"\");",
  "            apriSchedaTac(f.tag, t);",
  "          })",
  "          .catch(function (x) { disegna(\"⚠️ \" + x.message); });",
  "      }",
  "    };",
  "    disegna();",
  "  }",
  "  function apriConfTac() {",
  "    var pn = aprePannello(), d = S.tac, c = JSON.parse(JSON.stringify(d.conf));",
  "    function tog(chiave, on) { return '<button class=\"chip' + (on ? \" on\" : \"\") + '\" style=\"flex:none\" data-ctog=\"' + chiave + '\">' + (on ? \"✅ Sì\" : \"No\") + \"</button>\"; }",
  "    function selG(pos, attr, v) { var L = lato(c, pos); return '<select class=\"inp\" ' + attr + \">\" + L.chiavi.map(function (k) { return '<option value=\"' + k + '\"' + (v === k ? \" selected\" : \"\") + \">\" + L.ico[k] + \" \" + e(L.grav[k].n) + \"</option>\"; }).join(\"\") + \"</select>\"; }",
  "    // Una sezione (richiami o merito): gravità, soglie, scadenza e motivi",
  "    function sezione(pos) {",
  "      var L = lato(c, pos), p = pos ? \"P\" : \"\", az = pos ? d.azioniMerito : d.azioni, o = \"\";",
  "      o += '<div class=\"sec\">' + (pos ? \"Quanto vale un merito\" : \"Gravità dei richiami\") + \"</div>\";",
  "      L.chiavi.forEach(function (k) { o += '<div class=\"frow\"><span style=\"width:44px;font-size:13px\">' + L.ico[k] + '</span><input class=\"inp\" style=\"flex:1;min-width:0\" data-cgn' + p + '=\"' + k + '\" value=\"' + e(L.grav[k].n) + '\" maxlength=\"20\"><input class=\"inp\" type=\"number\" inputmode=\"numeric\" min=\"0\" max=\"50\" style=\"width:70px\" data-cgp' + p + '=\"' + k + '\" value=\"' + e(L.grav[k].p) + '\"><span class=\"muted\" style=\"font-size:12px\">punti</span></div>'; });",
  "      o += '<div class=\"sec\">' + (pos ? \"Soglie di merito\" : \"Soglie dei richiami\") + '</div><div class=\"muted\" style=\"font-size:13px\">' + (pos ? \"Arrivato a questi punti merito, il membro finisce tra «Da premiare». «Promozione» diventa Anziano o Co-capo in base al suo ruolo.\" : \"Arrivato a questi punti di richiamo, il membro finisce tra «Da decidere».\") + \"</div>\";",
  "      L.soglie.forEach(function (s, i) {",
  "        o += '<div class=\"frow\"><input class=\"inp\" type=\"number\" inputmode=\"numeric\" min=\"1\" max=\"500\" style=\"width:70px\" data-csp' + p + '=\"' + i + '\" value=\"' + e(s.p) + '\"><span class=\"muted\" style=\"font-size:12px\">punti →</span><select class=\"inp\" style=\"flex:1;min-width:0\" data-csa' + p + '=\"' + i + '\">' + Object.keys(az).map(function (a) { return '<option value=\"' + a + '\"' + (s.a === a ? \" selected\" : \"\") + \">\" + az[a] + \"</option>\"; }).join(\"\") + '</select><button class=\"mini\" style=\"margin-top:0\" data-csd' + p + '=\"' + i + '\" aria-label=\"Elimina soglia\">🗑</button></div>';",
  "      });",
  "      if (L.soglie.length < 8) o += '<button class=\"btn s\" data-cadd=\"soglia' + p + '\">➕ Aggiungi soglia</button>';",
  "      o += '<div class=\"frow\" style=\"margin-top:12px\"><span>' + (pos ? \"Un merito\" : \"Un richiamo\") + ' conta per</span><input class=\"inp\" type=\"number\" inputmode=\"numeric\" min=\"0\" max=\"3650\" style=\"width:76px\" id=\"cscad' + p + '\" value=\"' + e(pos ? c.scadenzaPos : c.scadenza) + '\"><span>giorni</span></div><div class=\"muted\" style=\"font-size:12px\">0 = non scadono mai.</div>';",
  "      o += '<div class=\"sec\">' + (pos ? \"Motivi di merito\" : \"Motivi di richiamo\") + '</div><div class=\"muted\" style=\"font-size:13px\">Emoji, nome e valore proposto quando lo scegli.</div>';",
  "      L.motivi.forEach(function (m, i) {",
  "        o += '<div class=\"frow\"><input class=\"inp\" style=\"width:48px;text-align:center;padding:8px 4px\" data-cme' + p + '=\"' + i + '\" value=\"' + e(m.e) + '\" maxlength=\"8\"><input class=\"inp\" style=\"flex:1;min-width:0\" data-cmn' + p + '=\"' + i + '\" value=\"' + e(m.n) + '\" maxlength=\"60\">' + selG(pos, \"data-cmg\" + p + '=\"' + i + '\" style=\"width:86px\"', m.g) + (L.motivi.length > 1 ? '<button class=\"mini\" style=\"margin-top:0\" data-cmd' + p + '=\"' + i + '\" aria-label=\"Elimina motivo\">🗑</button>' : \"\") + \"</div>\";",
  "      });",
  "      if (L.motivi.length < 30) o += '<button class=\"btn s\" data-cadd=\"motivo' + p + '\">➕ Aggiungi motivo</button>';",
  "      return o;",
  "    }",
  "    function disegna(msg) {",
  "      var o = '<div class=\"grab\"></div><h2 style=\"font-size:20px\">⚙️ Impostazioni del taccuino</h2><div class=\"muted\" style=\"margin-top:4px\">Valgono per tutti i capi. Le segnalazioni già scritte tengono i punti che avevano.</div>';",
  "      o += '<div class=\"card\" style=\"margin-top:14px\"><div class=\"nm\">👎 Richiami</div>' + sezione(false) + \"</div>\";",
  "      o += '<div class=\"card\"><div class=\"nm\">👍 Merito</div>' + sezione(true) + \"</div>\";",
  "      o += '<div class=\"frow\" style=\"justify-content:space-between\"><span>Dopo una decisione i punti di quel tipo ripartono da zero<br><span class=\"muted\" style=\"font-size:12px\">«Non ancora» sul merito non azzera.</span></span>' + tog(\"azzera\", c.azzera) + \"</div>\";",
  "      o += '<div class=\"sec\">Proposte automatiche del bot</div><div class=\"muted\" style=\"font-size:13px\">Il bot controlla da solo e propone una segnalazione ai capi. Con «senza conferma» la aggiunge subito, firmata 🤖 Bot. Partono da quando le accendi: guerre e weekend di prima non contano.</div>';",
  "      Object.keys(d.automatiche).forEach(function (k) {",
  "        var a = c.auto[k], pos = d.automatiche[k].pos;",
  "        o += '<div class=\"card\" style=\"padding:12px;margin:8px 0;border-left:4px solid ' + (pos ? \"var(--ok)\" : \"var(--bad)\") + '\"><div class=\"frow\" style=\"justify-content:space-between;margin:0\"><b>' + (pos ? \"👍 \" : \"👎 \") + e(d.automatiche[k].n) + \"</b>\" + tog(\"auto.\" + k + \".on\", a.on) + \"</div>\";",
  "        if (a.on) o += '<div class=\"frow\"><span class=\"muted\" style=\"font-size:13px\">' + (pos ? \"Valore\" : \"Gravità\") + \"</span>\" + selG(pos, 'data-cag=\"' + k + '\" style=\"flex:1\"', a.g) + '</div><div class=\"frow\" style=\"justify-content:space-between;margin-bottom:0\"><span class=\"muted\" style=\"font-size:13px\">Aggiungi senza conferma</span>' + tog(\"auto.\" + k + \".diretto\", a.diretto) + \"</div>\";",
  "        o += \"</div>\";",
  "      });",
  "      o += '<div class=\"sec\">📣 Annunci nel gruppo</div><div class=\"muted\" style=\"font-size:13px\">Solo cose positive: i richiami non vanno mai nel gruppo. Va il nome, cosa è successo e, se lo scrivi, il messaggio pubblico: mai le note.</div>';",
  "      if (!d.haGruppo) o += '<div class=\"muted\" style=\"font-size:12px;color:var(--bad)\">Manca TG_CHAT_ID: senza il gruppo salvato gli annunci non partono.</div>';",
  "      o += '<div class=\"frow\" style=\"justify-content:space-between\"><span>Promozioni (Anziano, Co-capo)</span>' + tog(\"annunci.promozioni\", c.annunci.promozioni) + \"</div>\";",
  "      o += '<div class=\"frow\" style=\"justify-content:space-between\"><span>Menzioni</span>' + tog(\"annunci.menzioni\", c.annunci.menzioni) + \"</div>\";",
  "      o += '<div class=\"frow\" style=\"justify-content:space-between\"><span>👍 Ogni merito aggiunto da un capo<br><span class=\"muted\" style=\"font-size:12px\">Nome e motivo (se non è «Altro»), più il messaggio pubblico se lo scrivi. Si può spegnere anche per il singolo merito.</span></span>' + tog(\"annunci.meriti\", c.annunci.meriti) + \"</div>\";",
  "      o += '<div class=\"frow\" style=\"justify-content:space-between\"><span>👍 Meriti proposti dal bot (3 stelle, donatori…)<br><span class=\"muted\" style=\"font-size:12px\">Spento di partenza: potrebbero essere tanti messaggi.</span></span>' + tog(\"annunci.meritiBot\", c.annunci.meritiBot) + \"</div>\";",
  "      o += '<div class=\"sec\">Avvisi in privato</div><div class=\"muted\" style=\"font-size:13px\">🔒 I richiami non arrivano mai al membro né a nessun altro: solo Capo e Co-capi li vedono. Gli avvisi partono solo verso chi ha avviato il bot in privato.</div>';",
  "      o += '<div class=\"frow\" style=\"justify-content:space-between\"><span>👍 Al membro, quando supera una soglia di merito<br><span class=\"muted\" style=\"font-size:12px\">«I capi hanno notato il tuo impegno».</span></span>' + tog(\"avvisi.membroPos\", c.avvisi.membroPos) + \"</div>\";",
  "      o += '<div class=\"frow\" style=\"justify-content:space-between\"><span>Al Capo e ai Co-capi verificati, quando qualcuno supera una soglia<br><span class=\"muted\" style=\"font-size:12px\">Mai alla persona segnalata.</span></span>' + tog(\"avvisi.capi\", c.avvisi.capi) + \"</div>\";",
  "      o += '<button class=\"btn\" id=\"csalva\">💾 Salva impostazioni</button>';",
  "      if (msg) o += '<div class=\"center\" style=\"margin-top:10px;font-weight:700\">' + e(msg) + \"</div>\";",
  "      pn.innerHTML = o;",
  "    }",
  "    function ridisegna() { var st = pn.scrollTop; disegna(); pn.scrollTop = st; }",
  "    function scrivi(ev) {",
  "      var t = ev.target;",
  "      if (!t.attributes) return;",
  "      for (var i = 0; i < t.attributes.length; i++) {",
  "        var nm = t.attributes[i].name, v = t.attributes[i].value, m = /^data-c(gn|gp|sp|sa|me|mn|mg)(p?)$/.exec(nm);",
  "        if (m) {",
  "          var L = lato(c, m[2] === \"p\");",
  "          if (m[1] === \"gn\") L.grav[v].n = t.value;",
  "          else if (m[1] === \"gp\") L.grav[v].p = t.value;",
  "          else if (m[1] === \"sp\") L.soglie[v].p = t.value;",
  "          else if (m[1] === \"sa\") L.soglie[v].a = t.value;",
  "          else if (m[1] === \"me\") L.motivi[v].e = t.value;",
  "          else if (m[1] === \"mn\") L.motivi[v].n = t.value;",
  "          else L.motivi[v].g = t.value;",
  "          return;",
  "        }",
  "        if (nm === \"data-cag\") { c.auto[v].g = t.value; return; }",
  "      }",
  "      if (t.id === \"cscad\") c.scadenza = t.value;",
  "      else if (t.id === \"cscadP\") c.scadenzaPos = t.value;",
  "    }",
  "    pn.oninput = scrivi;",
  "    pn.onchange = scrivi;",
  "    pn.onclick = function (ev) {",
  "      var t = ev.target, b = t.closest(\"[data-ctog]\");",
  "      if (b) {",
  "        var p = b.getAttribute(\"data-ctog\").split(\".\"), o = c;",
  "        for (var i = 0; i < p.length - 1; i++) o = o[p[i]];",
  "        o[p[p.length - 1]] = !o[p[p.length - 1]];",
  "        tick(); ridisegna(); return;",
  "      }",
  "      if ((b = t.closest(\"[data-csd]\")) || (b = t.closest(\"[data-csdP]\"))) { var sp = b.hasAttribute(\"data-csdP\"); lato(c, sp).soglie.splice(Number(b.getAttribute(sp ? \"data-csdP\" : \"data-csd\")), 1); tick(); ridisegna(); return; }",
  "      if ((b = t.closest(\"[data-cmd]\")) || (b = t.closest(\"[data-cmdP]\"))) { var mp = b.hasAttribute(\"data-cmdP\"); lato(c, mp).motivi.splice(Number(b.getAttribute(mp ? \"data-cmdP\" : \"data-cmd\")), 1); tick(); ridisegna(); return; }",
  "      if ((b = t.closest(\"[data-cadd]\"))) {",
  "        var cosa = b.getAttribute(\"data-cadd\"), pos = /P$/.test(cosa), L = lato(c, pos);",
  "        if (cosa.indexOf(\"soglia\") === 0) {",
  "          var ult = L.soglie.length ? Number(L.soglie[L.soglie.length - 1].p) || 0 : 0;",
  "          L.soglie.push({ p: ult + 3, a: pos ? \"menzione\" : \"valuta\" });",
  "        } else L.motivi.push({ id: \"m\" + Date.now().toString(36), e: pos ? \"✨\" : \"📝\", n: \"Nuovo motivo\", g: pos ? \"bravo\" : \"lieve\" });",
  "        tick(); ridisegna(); return;",
  "      }",
  "      if (t.id === \"csalva\") {",
  "        t.textContent = \"Salvo…\";",
  "        postTac(\"/api/taccuino/conf\", { conf: c }).then(function (x) { c = JSON.parse(JSON.stringify(x.conf)); tick(); disegna(\"✅ Impostazioni salvate\"); }).catch(function (x) { t.textContent = \"💾 Salva impostazioni\"; disegna(\"⚠️ \" + x.message); });",
  "      }",
  "    };",
  "    disegna();",
  "  }",
  "  // Clic nella scheda Taccuino (ritorna true se il clic era suo)",
  "  function clickTac(ev) {",
  "    var t = ev.target, c;",
  "    if (t.id === \"tverifica\") {",
  "      var tok = (document.getElementById(\"ttok\").value || \"\").trim();",
  "      if (!tok) return true;",
  "      t.textContent = \"Verifico…\";",
  "      api(\"/api/verifica\", { method: \"POST\", headers: { \"content-type\": \"application/json\" }, body: JSON.stringify({ token: tok }) }).then(function (d) {",
  "        S.tac = d; S.scudi = null;",
  "        if (S.home) S.home.capo = { puo: !!d.gestore.puo, motivo: d.gestore.motivo || null };",
  "        tick(); viewTac();",
  "      }).catch(function (x) { t.textContent = \"✅ Verifica\"; var m = document.getElementById(\"tmsg\"); if (m) m.textContent = \"⚠️ \" + x.message; });",
  "      return true;",
  "    }",
  "    if ((c = t.closest(\"[data-tf]\"))) { S.tf = c.getAttribute(\"data-tf\"); tick(); viewTac(); return true; }",
  "    if ((c = t.closest(\"[data-tpg]\"))) { S.tpg[c.getAttribute(\"data-tpg\")] = c.getAttribute(\"data-tgv\"); tick(); var y = window.scrollY; viewTac(); window.scrollTo(0, y); return true; }",
  "    if ((c = t.closest(\"[data-tpok]\")) || (c = t.closest(\"[data-tpno]\"))) {",
  "      var ok = c.hasAttribute(\"data-tpok\"), id = c.getAttribute(ok ? \"data-tpok\" : \"data-tpno\");",
  "      c.textContent = \"…\";",
  "      postTac(\"/api/taccuino/proposta\", { id: id, ok: ok, g: S.tpg[id] }).then(function () { tick(); }).catch(function (x) { c.textContent = \"⚠️ \" + x.message; });",
  "      return true;",
  "    }",
  "    if ((c = t.closest(\"[data-tsch]\"))) { apriSchedaTac(c.getAttribute(\"data-tsch\")); return true; }",
  "    if ((c = t.closest(\"[data-tnew]\"))) { var v = c.getAttribute(\"data-tnew\"); apriNuovaTac(v === \"1\" ? \"\" : v, false); return true; }",
  "    if ((c = t.closest(\"[data-tconf]\"))) { apriConfTac(); return true; }",
  "    return false;",
  "  }",
  "",
  "  /* ---------- navigazione ---------- */",
  "  function render() {",
  "    tabCapi();",
  "    document.querySelectorAll(\"#tabs button\").forEach(function (b) { b.classList.toggle(\"on\", b.getAttribute(\"data-t\") === S.tab); });",
  "    if (!S.home && S.tab !== \"regole\") { view.innerHTML = skel(); return; }",
  "    if (S.tab === \"clan\") viewClan();",
  "    else if (S.tab === \"guerra\") { viewGuerra(); if (S.home.guerra && S.home.guerra.tipo === \"cwl\" && !S.cwl) caricaCwl(); }",
  "    else if (S.tab === \"scudi\") { viewScudi(); if (!S.scudi) caricaScudi(); }",
  "    else if (S.tab === \"grafici\") { viewGrafici(); if (!S.storia) api(\"/api/storia\").then(function (s) { S.storia = s; if (S.tab === \"grafici\") viewGrafici(); }).catch(function (x) { view.innerHTML = errore(x.message); }); }",
  "    else if (S.tab === \"regole\") viewRegole();",
  "    else if (S.tab === \"taccuino\") { viewTac(); if (!S.tac) caricaTac(); }",
  "    else viewIo();",
  "  }",
  "  // stemma del clan: arriva dal gioco; lo ricorda per mostrarlo subito alla prossima apertura",
  "  function mostraStemma(url) {",
  "    var box = document.getElementById(\"stemma\");",
  "    if (!box || !url || box.getAttribute(\"data-u\") === url) return;",
  "    var img = new Image(); img.className = \"crest\"; img.alt = \"\";",
  "    img.onload = function () { box.innerHTML = \"\"; box.appendChild(img); box.setAttribute(\"data-u\", url); };",
  "    img.src = url;",
  "  }",
  "  try { mostraStemma(localStorage.getItem(\"stemma\")); } catch (x) {}",
  "  function sottotitolo(h) {",
  "    var el = document.getElementById(\"tsub\"); if (el && h && h.clan) el.textContent = h.clan.nome + \" · \" + h.clan.tag + \" · Liv. \" + h.clan.livello;",
  "    if (h && h.clan && h.clan.stemma) { mostraStemma(h.clan.stemma); try { localStorage.setItem(\"stemma\", h.clan.stemma); } catch (x) {} }",
  "  }",
  "  function carica(forza) {",
  "    if (!INIT) { view.innerHTML = '<div class=\"empty\">📱<br>Apri questa app da Telegram, dal bot del clan.</div>'; return; }",
  "    if (!S.home) view.innerHTML = skel();",
  "    // le regole arrivano subito, senza aspettare i dati di Clash",
  "    if (!S.regole) api(\"/api/regole\").then(function (r) { S.regole = r.regole; S.nome = r.utente.nome; var el = document.getElementById(\"tsub\"); if (el && !S.home && S.nome) el.textContent = \"Ciao \" + S.nome + \"!\"; if (S.tab === \"regole\") render(); }).catch(function () {});",
  "    api(\"/api/home\").then(function (h) { S.home = h; sottotitolo(h); if (forza) S.storia = null; render(); }).catch(function (x) { if (!S.home) view.innerHTML = errore(x.message); });",
  "  }",
  "  document.getElementById(\"tabs\").addEventListener(\"click\", function (ev) {",
  "    var b = ev.target.closest(\"button\"); if (!b) return;",
  "    S.tab = b.getAttribute(\"data-t\"); tick(); render(); window.scrollTo(0, 0);",
  "  });",
  "  view.addEventListener(\"click\", function (ev) {",
  "    if (clickTac(ev)) return;",
  "    var rp = ev.target.closest(\"[data-replay]\"); if (rp) { apriReplay(rp.getAttribute(\"data-replay\")); return; }",
  "    var c = ev.target.closest(\"[data-vai]\"); if (c) { S.tab = c.getAttribute(\"data-vai\"); tick(); render(); window.scrollTo(0, 0); return; }",
  "    c = ev.target.closest(\"[data-o]\"); if (c) { S.ord = c.getAttribute(\"data-o\"); tick(); viewClan(); return; }",
  "    c = ev.target.closest(\"[data-g]\"); if (c) { S.grafico = c.getAttribute(\"data-g\"); tick(); viewGrafici(); return; }",
  "    c = ev.target.closest(\"[data-gf]\"); if (c) { var gk = c.getAttribute(\"data-gf\"), gv = c.getAttribute(\"data-gv\"); S.gf[gk] = /^\\d+$/.test(gv) ? Number(gv) : gv; S.gSel = {}; salvaGf(); tick(); rigrafici(); return; }",
  "    c = ev.target.closest(\"[data-gpick]\"); if (c) { apriScelta(); return; }",
  "    c = ev.target.closest(\"[data-gleg]\"); if (c) { var gn = c.getAttribute(\"data-gleg\"); if (S.gNasc[gn]) delete S.gNasc[gn]; else S.gNasc[gn] = 1; tick(); rigrafici(); return; }",
  "    c = ev.target.closest(\"[data-bi]\"); if (c) { var bk = c.getAttribute(\"data-bk\"), bi = Number(c.getAttribute(\"data-bi\")); S.gSel[bk] = S.gSel[bk] === bi ? null : bi; tick(); rigrafici(); return; }",
  "    c = ev.target.closest(\"[data-me]\"); if (c) { S.ioScelto = c.getAttribute(\"data-me\"); tick(); render(); window.scrollTo(0, 0); return; }",
  "    if (ev.target.id === \"iocambia\") { S.ioScelto = null; S.home.ioVecchio = null; tick(); render(); return; }",
  "    if (ev.target.id === \"ioverifica\") {",
  "      var tok = (document.getElementById(\"iotok\").value || \"\").trim(), bt = ev.target, msg = document.getElementById(\"iomsg\");",
  "      if (!tok) { msg.textContent = \"Incolla il token API.\"; return; }",
  "      bt.textContent = \"Verifico…\";",
  "      collega(S.ioScelto || S.home.ioVecchio, tok, function () { carica(true); render(); }, function (x) { bt.textContent = \"✅ Verifica e collega\"; msg.textContent = \"⚠️ \" + x.message; });",
  "      return;",
  "    }",
  "    c = ev.target.closest(\"[data-mov]\"); if (c) { apriMovimenti(); return; }",
  "    c = ev.target.closest(\"[data-att]\"); if (c) { apriAttacco(c.getAttribute(\"data-att\")); return; }",
  "    c = ev.target.closest(\"[data-fs]\"); if (c) { S.fs = c.getAttribute(\"data-fs\"); tick(); viewScudi(); return; }",
  "    c = ev.target.closest(\"[data-imp]\"); if (c) { if (S.scudi) apriImpScudi(); return; }",
  "    c = ev.target.closest(\"[data-tag]\"); if (c) apriGiocatore(c.getAttribute(\"data-tag\"));",
  "  });",
  "  document.getElementById(\"sheet\").addEventListener(\"click\", function (ev) { if (ev.target.id === \"sheet\") chiudi(); });",
  "  document.getElementById(\"rf\").addEventListener(\"click\", function () { tick(); delete S.home; S.home = null; S.scudi = null; S.tac = null; S.cwl = null; S.rep = null; S.prevFin = null; S.rlist = null; S.mod = null; carica(true); });",
  "  try { tg.BackButton.onClick(chiudi); } catch (x) {}",
  "  setInterval(function () {",
  "    var el = document.getElementById(\"cd\");",
  "    if (el) el.textContent = el.getAttribute(\"data-p\") + dur(Number(el.getAttribute(\"data-t\")) - Date.now());",
  "  }, 20000);",
  "  setInterval(function () { if (!document.hidden && S.tab !== \"io\" && S.tab !== \"regole\") carica(false); }, 90000);",
  "  carica(false);",
  "})();",
  "</script>",
  "</body>",
  "</html>",
].join("\n");
// APP_HTML_END

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

async function hmacSha256(chiave, messaggio) {
  const k = await crypto.subtle.importKey(
    "raw",
    typeof chiave === "string" ? new TextEncoder().encode(chiave) : chiave,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  return crypto.subtle.sign("HMAC", k, new TextEncoder().encode(messaggio));
}

// Controlla che i dati arrivino davvero da Telegram (firma con il token del bot). Restituisce l'utente o null.
async function verificaInitData(env, initData) {
  if (!initData || !env.TG_BOT_TOKEN) return null;
  const params = new URLSearchParams(initData);
  const hash = params.get("hash");
  if (!hash) return null;
  params.delete("hash");
  const dcs = [...params.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : 1))
    .map(([k, v]) => `${k}=${v}`)
    .join("\n");
  const chiave = await hmacSha256("WebAppData", env.TG_BOT_TOKEN);
  if (hex(await hmacSha256(chiave, dcs)) !== hash) return null;
  if (!(Date.now() / 1000 - Number(params.get("auth_date") || 0) < 86400)) return null;
  try {
    return JSON.parse(params.get("user") || "null") || { id: 0 };
  } catch (e) {
    return { id: 0 };
  }
}

// Piccola memoria per non rifare le stesse richieste a Supercell a ogni apertura dell'app
const MEMO = new Map();
async function inCache(chiave, ttl, fn) {
  const v = MEMO.get(chiave);
  if (v && Date.now() - v.t < ttl) return v.d;
  const d = await fn();
  MEMO.set(chiave, { t: Date.now(), d });
  if (MEMO.size > 200) MEMO.delete(MEMO.keys().next().value);
  return d;
}

// ----- Storico giornaliero (serve il KV STORICO): un punto al giorno per i grafici -----

async function leggiSnap(env) {
  if (!env.STORICO) return [];
  try {
    return JSON.parse((await env.STORICO.get("snap")) || "[]");
  } catch (e) {
    return [];
  }
}

async function registraSnapshot(env, now) {
  if (!env.STORICO) return;
  const giorno = new Date(now).toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });
  if ((await env.STORICO.get("snapultimo")) === giorno) return;
  const { ok, data: c } = await coc("", env);
  if (!ok || !c.memberList) return;
  const snaps = await leggiSnap(env);
  if (!snaps.length || snaps[snaps.length - 1].g !== giorno)
    snaps.push({ g: giorno, p: c.clanPoints, m: Object.fromEntries(c.memberList.map((m) => [m.tag, [m.trophies, m.donations, m.donationsReceived]])) });
  let nomi = {};
  try {
    nomi = JSON.parse((await env.STORICO.get("snapnomi")) || "{}");
  } catch (e) {}
  for (const m of c.memberList) nomi[m.tag] = m.name;
  await env.STORICO.put("snap", JSON.stringify(snaps.slice(-90)));
  await env.STORICO.put("snapnomi", JSON.stringify(nomi));
  await env.STORICO.put("snapultimo", giorno);
}

// ----- Dati per l'app -----

function guerraPerApp(w, tipo, extra = {}) {
  const per = w.attacksPerMember || 2;
  const posNemico = new Map(w.opponent.members.map((m) => [m.tag, m.mapPosition]));
  return {
    tipo,
    stato: w.state,
    size: w.teamSize,
    inizio: parseTime(w.startTime),
    fine: parseTime(w.endTime),
    avversario: { nome: w.opponent.name, tag: w.opponent.tag, stemma: immagine(w.opponent.badgeUrls) },
    noi: { nome: w.clan.name, stemma: immagine(w.clan.badgeUrls), stelle: w.clan.stars, distr: w.clan.destructionPercentage, att: w.clan.attacks || 0 },
    loro: { stelle: w.opponent.stars, distr: w.opponent.destructionPercentage, att: w.opponent.attacks || 0 },
    esito: w.state === "warEnded" ? esito(w) : null,
    per,
    membri: [...w.clan.members].sort(perPosizione).map((m) => ({
      pos: m.mapPosition,
      nome: m.name,
      tag: m.tag,
      th: m.townhallLevel,
      att: (m.attacks || []).map((a) => ({ s: a.stars, d: a.destructionPercentage, b: posNemico.get(a.defenderTag) || null })),
      manca: per - (m.attacks || []).length,
    })),
    nemici: [...w.opponent.members].sort(perPosizione).map((m) => ({
      pos: m.mapPosition,
      nome: m.name,
      th: m.townhallLevel,
      best: (m.bestOpponentAttack || {}).stars || 0,
    })),
    ...extra,
  };
}

async function statoGuerraApp(env) {
  const g = await guerraGrezza(env);
  return g ? guerraPerApp(g.w, g.tipo, { id: `${g.tipo}:${g.w.endTime}:${g.w.opponent.tag}`, ...g.extra }) : null;
}

async function datiHome(env) {
  const [rc, rr, guerra, storico] = await Promise.all([
    coc("", env),
    coc(`/capitalraidseasons?limit=${WEEKEND_DASHBOARD + 1}`, env),
    statoGuerraApp(env).catch(() => null),
    leggiStorico(env),
  ]);
  if (!rc.ok) throw new Error("clan");
  const c = rc.data;
  const mov = ((await leggiJson(env, "movimenti", null)) || {}).membri || {};
  const items = rr.ok ? rr.data.items || [] : [];
  const raids = items.filter((r) => r.state !== "ongoing").slice(0, WEEKEND_DASHBOARD);
  const cap = items.find((r) => r.state === "ongoing") || items[0] || null;
  const guerre = (storico || []).filter((g) => g.fine >= Date.now() - GIORNI_DASHBOARD * DAY);
  const righe = calcolaRighe(c.memberList, raids, guerre);
  const capMem = new Map((cap ? cap.members || [] : []).map((m) => [m.tag, m]));
  return {
    adesso: Date.now(),
    clan: {
      nome: c.name,
      tag: c.tag,
      livello: c.clanLevel,
      punti: c.clanPoints,
      membri: c.members,
      guerreVinte: c.warWins,
      serie: c.warWinStreak || 0,
      lega: c.warLeague ? c.warLeague.name : "",
      descrizione: c.description || "",
      // stemma del clan come nel gioco (immagine ufficiale dall'API di Clash): l'app lo mostra in alto
      stemma: immagine(c.badgeUrls),
      etichette: (c.labels || []).map((l) => ({ nome: NOMI_ETICHETTE[l.name] || l.name, icona: immagine(l.iconUrls) })),
    },
    membri: righe.map((x) => {
      const cm = capMem.get(x.m.tag);
      return {
        tag: x.m.tag,
        nome: x.m.name,
        ruolo: x.m.role,
        th: x.m.townHallLevel,
        rango: x.m.clanRank,
        trofei: x.m.trophies,
        don: x.m.donations,
        ric: x.m.donationsReceived,
        punteggio: x.score,
        gf: x.gf,
        gd: x.gd,
        cf: x.cf,
        cd: x.cd,
        bottino: cm ? cm.capitalResourcesLooted : 0,
        att: cm ? cm.attacks : 0,
        lim: cm ? cm.attackLimit + (cm.bonusAttackLimit || 0) : ATTACCHI_CAPITALE,
        // data di ingresso nel clan (stima = "almeno dal", per chi c'era già al primo avvio) e quante volte è entrato
        dal: mov[x.m.tag] ? mov[x.m.tag].dal : null,
        stima: mov[x.m.tag] ? !!mov[x.m.tag].stima : false,
        volte: mov[x.m.tag] ? mov[x.m.tag].volte || 1 : 1,
      };
    }),
    capitale: cap
      ? {
          attivo: cap.state === "ongoing",
          fine: parseTime(cap.endTime),
          totale: cap.capitalTotalLoot,
          attacchi: cap.totalAttacks,
          partecipanti: (cap.members || []).length,
          conquistate: cap.raidsCompleted,
          distretti: cap.enemyDistrictsDestroyed,
        }
      : null,
    guerra,
    haKv: !!env.STORICO,
    guerreContate: guerre.length,
    weekendContati: raids.length,
  };
}

// Cerca un giocatore; se Clash è momentaneamente in difficoltà riprova una volta
async function giocatoreRiprova(tag, env) {
  let r = await giocatore(tag, env).catch(() => ({ ok: false, status: 0, data: {} }));
  if (!r.ok && (r.status === 0 || r.status === 429 || r.status >= 500)) {
    await new Promise((res) => setTimeout(res, 800));
    r = await giocatore(tag, env).catch(() => ({ ok: false, status: 0, data: {} }));
  }
  return r;
}

// Spiegazione breve (senza HTML) di un errore di Clash, mostrata nell'app
function messaggioCoc(status, motivo) {
  const cod = `errore ${status || "di rete"}${motivo ? " · " + motivo : ""}`;
  if (status === 403 || /invalidIp|accessDenied/i.test(motivo || "")) return `La chiave API non è valida o l'IP non coincide (${cod}). Controlla COC_TOKEN.`;
  if (status === 429) return `Troppe richieste a Clash in poco tempo (${cod}). Riprova tra qualche secondo.`;
  if (status === 503) return `Clash of Clans è in manutenzione (${cod}).`;
  return `Clash non risponde in questo momento (${cod}). Riprova tra poco.`;
}

class ErroreCoc extends Error {
  constructor(r) {
    super("coc");
    this.stato = r.status;
    this.motivo = (r.data && r.data.reason) || "";
  }
}

async function datiGiocatoreApp(env, tag) {
  const r = await giocatoreRiprova(tag, env);
  if (r.status === 404) return null;
  if (!r.ok) throw new ErroreCoc(r);
  const p = r.data;
  const d = datiAnno(p);
  const a = analisiRush(p);
  const snaps = await leggiSnap(env);
  const mie = snaps.filter((s) => s.m[p.tag]);
  const storico = (await leggiStorico(env)) || [];
  return {
    tag: p.tag,
    nome: p.name,
    th: p.townHallLevel,
    ruolo: p.role || "",
    clan: p.clan ? p.clan.name : "",
    lega: (legaDi(p) || {}).name || "",
    legaIcona: immagine((legaDi(p) || {}).iconUrls), // icona della lega accanto ai trofei
    trofei: p.trophies,
    record: p.bestTrophies,
    stelleGuerra: p.warStars,
    don: p.donations,
    ric: p.donationsReceived,
    attVinti: p.attackWins,
    difVinte: p.defenseWins,
    d,
    rush: {
      verdetto: a.verdetto,
      mancaPrec: a.mancaPrec,
      mancaOra: a.mancaOra,
      lab: a.lab,
      equip: a.equip,
      eroi: a.eroi,
      priorita: a.priorita.map((u) => ({ n: nomeIt(u.name), l: u.level, m: u.maxLevel })),
    },
    serie: { g: mie.map((s) => s.g), tr: mie.map((s) => s.m[p.tag][0]), don: mie.map((s) => s.m[p.tag][1]) },
    guerre: storico
      .filter((g) => g.membri[p.tag])
      .slice(-12)
      .map((g) => ({ fine: g.fine, avv: g.avv, tipo: g.tipo, f: g.membri[p.tag].f, d: g.membri[p.tag].d, s: g.membri[p.tag].s })),
  };
}

async function datiStoria(env) {
  const [snaps, rr, storico, nomiRaw] = await Promise.all([
    leggiSnap(env),
    coc("/capitalraidseasons?limit=10", env),
    leggiStorico(env),
    env.STORICO ? env.STORICO.get("snapnomi") : null,
  ]);
  let nomi = {};
  try {
    nomi = JSON.parse(nomiRaw || "{}");
  } catch (e) {}
  const ultimi = snaps.length ? Object.keys(snaps[snaps.length - 1].m) : [];
  return {
    haKv: !!env.STORICO,
    giorni: snaps.map((s) => s.g),
    punti: snaps.map((s) => s.p),
    membri: ultimi.map((tag) => ({
      tag,
      nome: nomi[tag] || tag,
      tr: snaps.map((s) => (s.m[tag] ? s.m[tag][0] : null)),
      don: snaps.map((s) => (s.m[tag] ? s.m[tag][1] : null)),
    })),
    capitale: (rr.ok ? rr.data.items || [] : [])
      .filter((r) => r.state !== "ongoing")
      .map((r) => ({ fine: parseTime(r.endTime), totale: r.capitalTotalLoot, att: r.totalAttacks, part: (r.members || []).length }))
      .reverse(),
    guerre: (storico || []).slice(-30).map((g) => {
      const m = Object.values(g.membri);
      return {
        fine: g.fine, avv: g.avv, tipo: g.tipo,
        s: m.reduce((t, x) => t + x.s, 0), f: m.reduce((t, x) => t + x.f, 0), d: m.reduce((t, x) => t + x.d, 0),
        m: Object.fromEntries(Object.entries(g.membri).map(([tag, x]) => [tag, [x.n, x.f, x.d, x.s]])),
      };
    }),
  };
}

// Girone della CWL per l'app (scheda Guerra): classifica con lo stemma di ogni clan e risultato di ogni giornata.
// Legge tutte le guerre del girone (al massimo 1 + 7×4 richieste): per questo è un indirizzo a parte, tenuto in memoria 5 minuti.
async function datiCwlApp(env) {
  const { ok, data: g } = await coc("/currentwar/leaguegroup", env);
  if (!ok || !g.rounds || !g.rounds.length || g.state === "notInWar") return { attiva: false };
  const clan = new Map(
    (g.clans || []).map((c) => [c.tag, { tag: c.tag, nome: c.name, livello: c.clanLevel, stemma: immagine(c.badgeUrls), stelle: 0, distr: 0, vinte: 0, noi: c.tag === CLAN_TAG }])
  );
  const giornate = [];
  for (let i = 0; i < g.rounds.length; i++) {
    const tags = (g.rounds[i].warTags || []).filter((t) => t && t !== "#0");
    if (!tags.length) continue;
    const guerre = await Promise.all(
      tags.map((t) => cocApi("/clanwarleagues/wars/" + encodeURIComponent(t), env).then((r) => (r.ok ? r.data : null)).catch(() => null))
    );
    let nostra = null;
    for (const w of guerre) {
      if (!w || !w.clan) continue;
      if (w.clan.tag === CLAN_TAG || w.opponent.tag === CLAN_TAG) nostra = w;
      if (w.state === "preparation") continue;
      const finita = w.state === "warEnded";
      for (const [a, b] of [[w.clan, w.opponent], [w.opponent, w.clan]]) {
        const c = clan.get(a.tag);
        if (!c) continue;
        const vince = a.stars > b.stars || (a.stars === b.stars && a.destructionPercentage > b.destructionPercentage);
        c.stelle += a.stars + (finita && vince ? 10 : 0);
        c.distr += a.destructionPercentage;
        if (finita && vince) c.vinte++;
      }
    }
    if (!nostra) continue;
    if (nostra.opponent.tag === CLAN_TAG) [nostra.clan, nostra.opponent] = [nostra.opponent, nostra.clan];
    giornate.push({
      n: i + 1,
      stato: nostra.state,
      esito: nostra.state === "warEnded" ? esito(nostra) : null,
      avv: nostra.opponent.name,
      stemma: immagine(nostra.opponent.badgeUrls),
      noi: nostra.clan.stars,
      loro: nostra.opponent.stars,
    });
  }
  const classifica = [...clan.values()].sort((a, b) => b.stelle - a.stelle || b.distr - a.distr);
  return { attiva: true, stagione: g.season || "", giornate: g.rounds.length, classifica, risultati: giornate };
}

const regoleApp = () => ({ titolo: REGOLE_TITOLO, motto: REGOLE_MOTTO, chiusura: REGOLE_CHIUSURA, elenco: REGOLE });

async function apiApp(request, env, url) {
  const utente = await verificaInitData(env, request.headers.get("X-Init-Data") || "");
  if (!utente) return json({ errore: "Apri l'app da Telegram." }, 401);
  try {
    // Le regole non chiamano Supercell: la prima pagina dell'app si apre subito
    if (url.pathname === "/api/regole") return json({ regole: regoleApp(), utente: { nome: utente.first_name || "" } });
    if (url.pathname === "/api/home") {
      const d = await inCache("home", 45000, () => datiHome(env));
      // "io" è solo il profilo verificato con il token; un vecchio collegamento senza token va riconfermato
      const io = await profiloVerificato(env, utente.id);
      const vecchio = !io && env.STORICO && utente.id ? await env.STORICO.get("tg:" + utente.id) : null;
      const regole = regoleApp();
      // la scheda Taccuino compare solo a Capo e Co-capi (anche se devono ancora verificare il profilo)
      const g = await gestoreTaccuino(env, utente, d.membri).catch(() => ({ puo: false }));
      const capo = { puo: !!g.puo, motivo: g.motivo || null };
      return json({ ...d, io, ioVecchio: vecchio, regole, capo, utente: { nome: utente.first_name || "" } });
    }
    if (url.pathname === "/api/player") {
      const tag = normTag(url.searchParams.get("tag") || "");
      const d = await inCache("p:" + tag, 120000, () => datiGiocatoreApp(env, tag));
      return d ? json(d) : json({ errore: "Giocatore non trovato." }, 404);
    }
    if (url.pathname === "/api/attacco") {
      const tag = await profiloVerificato(env, utente.id);
      if (!tag) return json({ errore: "Per usare questa funzione collega prima il tuo profilo dalla scheda Io (serve il token API del gioco)." }, 400);
      const r = await giocatoreRiprova(tag, env);
      if (!r.ok) return json({ errore: r.status === 404 ? "Il tuo profilo collegato non esiste più: ricollegalo dalla scheda Io." : messaggioCoc(r.status, r.data && r.data.reason) }, r.status === 404 ? 404 : 502);
      return json(await costruisciContesto(env, r.data, Number(url.searchParams.get("b")) || 0));
    }
    if (url.pathname === "/api/movimenti") return json(await datiMovimenti(env));
    if (url.pathname === "/api/cwl") return json(await inCache("cwl", 300000, () => datiCwlApp(env)));
    // replay della guerra: quella in corso (o appena finita) oppure una salvata nell'archivio
    if (url.pathname === "/api/replay") {
      const id = url.searchParams.get("id");
      if (id) {
        const r = env.STORICO ? await env.STORICO.get("replay:" + id) : null;
        return r ? new Response(r, { headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } }) : json({ errore: "Questo replay non c'è più (si tengono 70 giorni)." }, 404);
      }
      const d = await inCache("replay", 60000, async () => {
        const g = await guerraGrezza(env);
        return g ? replayDa(g.w, g.tipo, g.extra) : { nessuna: true };
      });
      return json(d);
    }
    if (url.pathname === "/api/replay/lista") {
      const s = (await leggiStorico(env)) || [];
      return json({ haKv: !!env.STORICO, guerre: s.filter((g) => g.r).reverse().map((g) => ({ id: g.id, tipo: g.tipo, fine: g.fine, avv: g.avv, e: g.e, sc: g.sc })) });
    }
    if (url.pathname === "/api/modello") return json(await inCache("modello", 300000, () => datiModello(env)));
    if (url.pathname === "/api/storia") return json(await inCache("storia", 300000, () => datiStoria(env)));
    if (url.pathname.startsWith("/api/taccuino") || url.pathname === "/api/verifica") {
      const r = await apiTaccuino(request, env, url, utente);
      if (r) return r;
    }
    if (url.pathname.startsWith("/api/scudi")) {
      const r = await apiScudi(request, env, url, utente);
      if (r) return r;
    }
    if (url.pathname === "/api/collega" && request.method === "POST") {
      if (!env.STORICO) return json({ errore: "Per collegare il profilo serve lo spazio KV STORICO (vedi istruzioni nel codice del bot)." }, 400);
      if (!utente.id) return json({ errore: "Non riesco a sapere chi sei: apri l'app dal bot." }, 400);
      // "Sono io": si collega solo chi dimostra con il token API del gioco che il profilo è suo
      const corpo = await request.json().catch(() => ({}));
      const g = await giocatoreRiprova(normTag(corpo.tag || ""), env);
      if (g.status === 404) return json({ errore: "Giocatore non trovato." }, 404);
      if (!g.ok) return json({ errore: messaggioCoc(g.status, g.data && g.data.reason) }, 502);
      const v = await verificaTokenTag(env, g.data.tag, corpo.token);
      if (v.errore) return json({ errore: v.errore }, v.stato);
      await collegaVerificato(env, utente.id, g.data.tag);
      return json({ ok: true, tag: g.data.tag, nome: g.data.name });
    }
  } catch (e) {
    if (e instanceof ErroreCoc) return json({ errore: messaggioCoc(e.stato, e.motivo) }, 502);
    return json({ errore: "Dati non disponibili in questo momento, riprova tra poco." }, 502);
  }
  return json({ errore: "Non trovato." }, 404);
}

// ---------- Scudi di guerra (verde / rosso) ----------
// Lo scudo di guerra (warPreference) si legge solo dal profilo di ogni giocatore.
// Il Cron lo aggiorna insieme ai livelli delle truppe (4 membri ogni 5 minuti, chiave KV "donatori");
// l'app e il comando /scudi rileggono dal vivo i profili più vecchi di SCUDI_FRESCO.
// Le regole si cambiano dall'app: scheda Scudi → ⚙️ Imposta. Si può decidere lo scudo per Municipio
// oppure per singolo giocatore (la scelta sul giocatore vince su quella del suo Municipio).
// Possono cambiarle solo Capo e Co-capi che hanno confermato il profilo con il token API del gioco.

const SCUDI_LIVE_MAX = 40; // profili riletti dal vivo per volta (il piano gratuito di Cloudflare permette 50 richieste)
const SCUDI_FRESCO = 30 * 60000; // un profilo letto da meno di 30 minuti non viene riletto
const GESTORI_SCUDI = ["leader", "coLeader"]; // chi può cambiare le regole (aggiungi "admin" per gli Anziani)
const GESTORI_EXTRA = ["#J8V8GYRR"]; // altri giocatori che possono cambiarle anche se non sono Capo o Co-capo (tag tra virgolette, separati da virgola)
const GIORNI_SCUDI = [7, 14, 30, 60]; // periodi possibili per il controllo degli attacchi saltati

async function leggiJson(env, chiave, base) {
  if (!env.STORICO) return base;
  try {
    const v = await env.STORICO.get(chiave);
    return v ? JSON.parse(v) : base;
  } catch (e) {
    return base;
  }
}

async function regoleScudi(env) {
  const r = (await leggiJson(env, "scudi:regole", null)) || {};
  return { th: { ...(r.th || {}) }, gioc: { ...(r.gioc || {}) }, dal: r.dal || null, giorni: GIORNI_SCUDI.includes(r.giorni) ? r.giorni : 30, da: r.da || "", quando: r.quando || 0 };
}

// Regola di un Municipio: prima l'eccezione del singolo Municipio, poi la regola "dal Municipio N in poi", altrimenti libero.
// La regola "in poi" vale anche per i Municipi che nel clan ancora non ci sono (es. chi passa al 18).
const regolaPerTh = (regole, th) => regole.th[th] || (regole.dal && th >= regole.dal.th ? regole.dal.v : "libero");

// Regola di un giocatore: se il capo ha deciso lo scudo per lui vale quella, altrimenti la regola del suo Municipio.
const regolaPerGiocatore = (regole, tag, th) => (regole.gioc && regole.gioc[tag]) || regolaPerTh(regole, th);

// Attacchi di guerra/CWL saltati negli ultimi N giorni (dallo storico KV)
function saltatiPerMembro(storico, giorni) {
  const limite = Date.now() - giorni * DAY;
  const out = {};
  for (const g of storico || []) {
    if (g.fine < limite) continue;
    for (const [tag, x] of Object.entries(g.membri)) {
      const o = out[tag] || (out[tag] = { saltati: 0, guerre: 0 });
      o.guerre++;
      o.saltati += Math.max(0, x.d - x.f);
    }
  }
  return out;
}

async function datiScudi(env, live = true) {
  const rc = await coc("", env);
  if (!rc.ok || !rc.data.memberList) throw new ErroreCoc(rc);
  const membriClan = rc.data.memberList;
  const [regole, don, sc, storico] = await Promise.all([
    regoleScudi(env),
    leggiJson(env, "donatori", {}),
    leggiJson(env, "scudi", {}),
    leggiStorico(env),
  ]);

  // scudo più recente tra quello salvato dal Cron e quello letto dall'app
  const db = {};
  for (const [t, x] of Object.entries(don)) if (x && x.w) db[t] = { w: x.w, t: x.t };
  for (const [t, x] of Object.entries(sc)) if (x && x.w && (!db[t] || x.t > db[t].t)) db[t] = x;

  if (live) {
    const adesso = Date.now();
    const daLeggere = membriClan
      .filter((m) => !db[m.tag] || adesso - db[m.tag].t > SCUDI_FRESCO)
      .sort((a, b) => ((db[a.tag] || {}).t || 0) - ((db[b.tag] || {}).t || 0))
      .slice(0, SCUDI_LIVE_MAX);
    let letti = 0;
    for (let i = 0; i < daLeggere.length; i += 10) {
      const pezzo = daLeggere.slice(i, i + 10);
      const res = await Promise.all(pezzo.map((m) => giocatore(m.tag, env).then((r) => (r.ok ? r.data : null)).catch(() => null)));
      for (const p of res) {
        if (!p || !p.warPreference) continue;
        db[p.tag] = sc[p.tag] = { w: p.warPreference, t: adesso };
        letti++;
      }
    }
    if (letti && env.STORICO) {
      const attuali = new Set(membriClan.map((m) => m.tag));
      for (const t of Object.keys(sc)) if (!attuali.has(t)) delete sc[t];
      await env.STORICO.put("scudi", JSON.stringify(sc));
    }
  }

  const salt = saltatiPerMembro(storico, regole.giorni);
  const membri = membriClan
    .map((m) => {
      const s = db[m.tag];
      const w = s ? s.w : null; // "in" = verde, "out" = rosso
      const deve = regolaPerGiocatore(regole, m.tag, m.townHallLevel);
      const personale = !!regole.gioc[m.tag]; // scudo deciso per questo giocatore, non per il suo Municipio
      const auto = regolaPerTh(regole, m.townHallLevel); // cosa direbbe la sola regola del Municipio
      const perche = personale ? "Per questo giocatore" : `Al Municipio ${m.townHallLevel}`;
      const x = salt[m.tag] || { saltati: 0, guerre: 0 };
      const problemi = [];
      if (w && deve === "verde" && w !== "in") problemi.push(`${perche} lo scudo deve essere verde`);
      if (w && deve === "rosso" && w !== "out") problemi.push(`${perche} lo scudo deve essere rosso`);
      if (w === "in" && x.saltati > 0) problemi.push(`Scudo verde ma ha saltato ${attacchi(x.saltati)} negli ultimi ${regole.giorni} giorni`);
      return { tag: m.tag, nome: m.name, th: m.townHallLevel, ruolo: m.role, w, agg: s ? s.t : null, deve, personale, auto, saltati: x.saltati, guerre: x.guerre, problemi };
    })
    .sort((a, b) => b.problemi.length - a.problemi.length || b.th - a.th || a.nome.localeCompare(b.nome));

  return {
    membri,
    regole,
    ths: [...new Set(membriClan.map((m) => m.townHallLevel))].sort((a, b) => b - a),
    haKv: !!env.STORICO,
    haStorico: !!(storico && storico.length),
  };
}

// Chi ha aperto l'app può cambiare le regole? (Capo o Co-capo, profilo confermato con il token API del gioco)
async function gestoreScudi(env, utente, membri) {
  if (!env.STORICO) return { puo: false, motivo: "kv" };
  if (!utente.id) return { puo: false, motivo: "collega" };
  const [io, ver] = await Promise.all([env.STORICO.get("tg:" + utente.id), env.STORICO.get("gestore:" + utente.id)]);
  const me = membri.find((m) => m.tag === ver) || membri.find((m) => m.tag === io);
  if (!me) return { puo: false, motivo: "collega" };
  const base = { nome: me.nome, ruolo: me.ruolo };
  if (!GESTORI_SCUDI.includes(me.ruolo) && !GESTORI_EXTRA.map(normTag).includes(me.tag)) return { puo: false, motivo: "ruolo", ...base };
  if (ver !== me.tag) return { puo: false, motivo: "verifica", ...base };
  return { puo: true, ...base };
}

async function rispostaScudi(env, utente, forza) {
  if (forza) MEMO.delete("scudi");
  const d = await inCache("scudi", 60000, () => datiScudi(env));
  return { ...d, gestore: await gestoreScudi(env, utente, d.membri) };
}

async function apiScudi(request, env, url, utente) {
  if (url.pathname === "/api/scudi") return json(await rispostaScudi(env, utente));

  if (url.pathname === "/api/scudi/verifica" && request.method === "POST") {
    if (!env.STORICO || !utente.id) return json({ errore: "Serve lo spazio KV STORICO e l'app aperta da Telegram." }, 400);
    const corpo = await request.json().catch(() => ({}));
    const token = String(corpo.token || "").trim();
    const tag = await env.STORICO.get("tg:" + utente.id);
    if (!tag) return json({ errore: "Collega prima il tuo profilo dalla scheda Io." }, 400);
    if (!token) return json({ errore: "Scrivi il token API." }, 400);
    const r = await fetch(API + "/players/" + encodeURIComponent(tag) + "/verifytoken", {
      method: "POST",
      headers: { Authorization: "Bearer " + env.COC_TOKEN, "content-type": "application/json" },
      body: JSON.stringify({ token }),
    });
    const v = await r.json().catch(() => ({}));
    if (!r.ok) return json({ errore: messaggioCoc(r.status, v.reason) }, 502);
    if (v.status !== "ok") return json({ errore: "Token non valido: è scaduto o non è del tuo profilo. Copialo di nuovo dal gioco e incollalo subito." }, 400);
    await env.STORICO.put("gestore:" + utente.id, tag);
    await env.STORICO.put("tgdi:" + tag, String(utente.id));
    return json(await rispostaScudi(env, utente));
  }

  if (url.pathname === "/api/scudi/regole" && request.method === "POST") {
    if (!env.STORICO) return json({ errore: "Per salvare le regole serve lo spazio KV STORICO." }, 400);
    const d = await datiScudi(env, false); // ruoli aggiornati, senza rileggere i profili
    const gestore = await gestoreScudi(env, utente, d.membri);
    if (!gestore.puo) return json({ errore: "Solo Capo e Co-capi con il profilo verificato possono cambiare le regole." }, 403);
    const corpo = await request.json().catch(() => ({}));
    const th = {};
    for (const [k, v] of Object.entries(corpo.th || {})) if (/^\d{1,2}$/.test(k) && ["verde", "rosso", "libero"].includes(v)) th[k] = v;
    const soglia = corpo.dal && Number(corpo.dal.th);
    const dal = soglia >= 1 && soglia <= 30 && ["verde", "rosso"].includes(corpo.dal.v) ? { th: soglia, v: corpo.dal.v } : null;
    const giorni = GIORNI_SCUDI.includes(Number(corpo.giorni)) ? Number(corpo.giorni) : 30;
    // regole per singolo giocatore: solo per chi è nel clan adesso (chi è uscito viene tolto)
    const nelClan = new Set(d.membri.map((m) => m.tag));
    const gioc = {};
    for (const [k, v] of Object.entries(corpo.gioc || {})) if (nelClan.has(k) && ["verde", "rosso", "libero"].includes(v)) gioc[k] = v;
    await env.STORICO.put("scudi:regole", JSON.stringify({ th, gioc, dal, giorni, da: gestore.nome, quando: Date.now() }));
    return json(await rispostaScudi(env, utente, true));
  }
  return null;
}

async function cmdScudi(env) {
  const d = await inCache("scudi", 60000, () => datiScudi(env));
  const verdi = d.membri.filter((m) => m.w === "in");
  const rossi = d.membri.filter((m) => m.w === "out");
  const ignoti = d.membri.filter((m) => !m.w);
  const male = d.membri.filter((m) => m.problemi.length);
  const personali = d.membri.filter((m) => m.personale);
  const simbolo = { libero: "libero", verde: "🟢", rosso: "🔴" };
  const perTh = d.ths.map((t) => `M${t}: ${verdi.filter((m) => m.th === t).length}`).join(" · ");
  const regole = d.ths.filter((t) => !d.regole.dal || d.regole.th[t]).map((t) => `M${t} ${simbolo[regolaPerTh(d.regole, t)]}`).join(" · ");
  return [
    `🛡️ <b>Scudi di guerra</b>`,
    `🟢 ${verdi.length} verdi · 🔴 ${rossi.length} rossi${ignoti.length ? ` · ❔ ${ignoti.length} non ancora letti` : ""}`,
    `<b>Verdi per Municipio:</b> ${perTh}`,
    `<b>Regole:</b> ${d.regole.dal ? `dal M${d.regole.dal.th} in poi ${simbolo[d.regole.dal.v]} · ` : ""}${regole}`,
    personali.length ? `<b>Per giocatore:</b> ${personali.map((m) => `${esc(m.nome)} ${simbolo[m.deve]}`).join(" · ")}` : null,
    "",
    male.length
      ? `⚠️ <b>Da sistemare (${male.length}):</b>\n` +
        male.map((m) => `• ${esc(m.nome)} (M${m.th}) ${m.w === "in" ? "🟢" : "🔴"}\n   ${m.problemi.map(esc).join("\n   ")}`).join("\n")
      : "✅ Tutti rispettano le regole degli scudi!",
    "",
    `<i>Le regole si cambiano dall'app: scheda Scudi → ⚙️ Imposta (solo Capo e Co-capi).</i>`,
  ]
    .filter((x) => x != null)
    .join("\n");
}

// ---------- Taccuino dei capi: richiami, meriti, punti e soglie ----------
// Visibile e modificabile SOLO da Capo e Co-capi (e da chi è in GESTORI_EXTRA) che hanno confermato il profilo
// con il token API del gioco: gli stessi permessi delle regole degli scudi. I membri non vedono nulla.
// Due contatori separati per ogni membro:
//   ⚠️ richiami (segnalazioni negative): superata una soglia il membro finisce tra «Da decidere» (avviso, retrocessione, espulsione)
//   ⭐ merito (segnalazioni positive): superata una soglia finisce tra «Da premiare» (menzione, promozione)
// Il bot NON può retrocedere, promuovere o espellere nel gioco (l'API di Clash permette solo di leggere): lo fa il capo
// nel gioco e poi segna la decisione nell'app. Promozioni e menzioni possono essere annunciate nel gruppo.
// Tutto si imposta dall'app: scheda Taccuino → ⚙️ Impostazioni.
// Dati nel KV STORICO: "taccuino" (segnalazioni, decisioni, proposte) e "taccuino:conf" (impostazioni).

// Chi può vedere e usare il taccuino: SOLO questi ruoli del gioco, con il profilo verificato dal token.
// Non vale la lista GESTORI_EXTRA degli scudi: i richiami li vedono e li ricevono esclusivamente Capo e Co-capi.
const RUOLI_TACCUINO = ["leader", "coLeader"];

async function gestoreTaccuino(env, utente, membri) {
  if (!env.STORICO) return { puo: false, motivo: "kv" };
  if (!utente.id) return { puo: false, motivo: "collega" };
  const [io, ver] = await Promise.all([env.STORICO.get("tg:" + utente.id), env.STORICO.get("gestore:" + utente.id)]);
  const me = membri.find((m) => m.tag === ver) || membri.find((m) => m.tag === io);
  if (!me) return { puo: false, motivo: "collega" };
  const base = { nome: me.nome, ruolo: me.ruolo };
  if (!RUOLI_TACCUINO.includes(me.ruolo)) return { puo: false, motivo: "ruolo", ...base };
  if (ver !== me.tag) return { puo: false, motivo: "verifica", ...base };
  return { puo: true, ...base };
}

const AZIONI_TACCUINO = { avviso: "⚠️ Avviso", retrocedi: "⬇️ Retrocedere", espelli: "🚪 Espellere", valuta: "📌 Da valutare" };
const AZIONI_MERITO = { menzione: "🏅 Menzione", promuovi: "⬆️ Promozione", vice: "👑 Da valutare per Co-capo" };
// Com'è andata una decisione di merito (la sceglie il capo; quelle con 📣 si possono annunciare nel gruppo)
const ESITI_MERITO = { menzione: "🏅 Menzione", vice: "👑 Promosso a Co-capo", anziano: "⬆️ Promosso ad Anziano", nonancora: "⏳ Non ancora" };
// Esiti di versioni precedenti: solo per mostrare lo storico, non si possono più scegliere
const ESITI_STORICI = { premio: "🎁 Premio" };
const GRAVITA_TACCUINO = ["lieve", "media", "grave"];
const GRAVITA_MERITO = ["bravo", "ottimo", "eccezionale"];
// Proposte automatiche del bot: pos = segnalazione positiva (merito)
const AUTO_TACCUINO = {
  saltato: { n: "Attacco di guerra saltato", pos: false },
  capitale: { n: "Niente attacchi nella Capitale", pos: false },
  scudo: { n: "Scudo sbagliato", pos: false },
  tre: { n: "Tutti gli attacchi di guerra a 3 stelle", pos: true },
  capcompleta: { n: "Tutti gli attacchi della Capitale usati", pos: true },
  donatori: { n: "Tra i 3 migliori donatori della stagione", pos: true },
};

// Impostazioni di partenza: si cambiano tutte dall'app
const CONF_TACCUINO = {
  motivi: [
    { id: "chat", e: "💬", n: "Inattivo in chat", g: "lieve" },
    { id: "donazioni", e: "🎁", n: "Non dona", g: "lieve" },
    { id: "ordini", e: "📋", n: "Non rispetta gli ordini del capo", g: "media" },
    { id: "scudo", e: "🛡️", n: "Scudo sbagliato", g: "lieve" },
    { id: "saltato", e: "⚔️", n: "Attacco di guerra saltato", g: "media" },
    { id: "orario", e: "⏱️", n: "Attacco fuori orario", g: "lieve" },
    { id: "capitale", e: "🏰", n: "Niente attacchi nella Capitale", g: "lieve" },
    { id: "castelli", e: "🏯", n: "Castelli non donati", g: "lieve" },
    { id: "profili", e: "👥", n: "Più di 2 profili", g: "grave" },
    { id: "comportamento", e: "🚫", n: "Comportamento scorretto", g: "grave" },
    { id: "altro", e: "📝", n: "Altro", g: "lieve" },
  ],
  motiviPos: [
    { id: "donatori", e: "🎁", n: "Tra i migliori donatori", g: "ottimo" },
    { id: "tre", e: "⭐", n: "Sempre 3 stelle in guerra", g: "ottimo" },
    { id: "capcompleta", e: "🏰", n: "Capitale sempre completa", g: "bravo" },
    { id: "cwl", e: "🎖️", n: "Ottima CWL", g: "ottimo" },
    { id: "aiuta", e: "🤝", n: "Aiuta i nuovi", g: "bravo" },
    { id: "chatpos", e: "💬", n: "Attivo in chat", g: "bravo" },
    { id: "rispetta", e: "⏱️", n: "Rispetta orari e ordini", g: "bravo" },
    { id: "altropos", e: "✨", n: "Altro", g: "bravo" },
  ],
  gravita: { lieve: { n: "Lieve", p: 1 }, media: { n: "Media", p: 2 }, grave: { n: "Grave", p: 3 } },
  gravitaPos: { bravo: { n: "Bravo", p: 1 }, ottimo: { n: "Ottimo", p: 2 }, eccezionale: { n: "Eccezionale", p: 3 } },
  soglie: [
    { p: 3, a: "avviso" },
    { p: 5, a: "retrocedi" },
    { p: 8, a: "espelli" },
  ],
  soglieMerito: [
    { p: 5, a: "menzione" },
    { p: 8, a: "promuovi" },
    { p: 12, a: "vice" },
  ],
  scadenza: 60, // giorni dopo cui un richiamo non conta più (0 = mai)
  scadenzaPos: 60, // giorni dopo cui un merito non conta più (0 = mai)
  azzera: true, // dopo una decisione i punti di quel contatore ripartono da zero («Non ancora» non azzera)
  auto: {
    saltato: { on: true, g: "media", diretto: false },
    capitale: { on: true, g: "lieve", diretto: false },
    scudo: { on: false, g: "lieve", diretto: false },
    tre: { on: true, g: "bravo", diretto: false },
    capcompleta: { on: false, g: "bravo", diretto: false },
    donatori: { on: true, g: "ottimo", diretto: false },
  },
  avvisi: { capi: false, membroPos: false },
  annunci: { promozioni: true, menzioni: true, meriti: true, meritiBot: false },
};

const intero = (v, min, max, base) => {
  const n = Math.round(Number(v));
  return v === "" || v == null || !isFinite(n) ? base : Math.max(min, Math.min(max, n));
};

// Controlla e completa le impostazioni (anche quelle arrivate dall'app)
function confTaccuino(raw) {
  const d = CONF_TACCUINO;
  raw = raw && typeof raw === "object" ? raw : {};
  const visti = new Set(); // gli id dei motivi sono unici fra richiami e meriti
  const pulisciMotivi = (lista, base, chiavi, bg) => {
    const out = (Array.isArray(lista) ? lista : base).slice(0, 30).map((m, i) => {
      let id = String((m && m.id) || "").replace(/[^a-z0-9_-]/gi, "").slice(0, 24) || "m" + i;
      while (visti.has(id)) id += "x";
      visti.add(id);
      return { id, e: String((m && m.e) || "📝").slice(0, 8), n: String((m && m.n) || "Motivo").trim().slice(0, 60) || "Motivo", g: chiavi.includes(m && m.g) ? m.g : bg };
    });
    return out.length ? out : base;
  };
  const pulisciGravita = (g, base, chiavi) => {
    const out = {};
    for (const k of chiavi) {
      const x = (g || {})[k] || {};
      out[k] = { n: String(x.n || base[k].n).trim().slice(0, 20) || base[k].n, p: intero(x.p, 0, 50, base[k].p) };
    }
    return out;
  };
  const pulisciSoglie = (lista, base, azioni, ba) => {
    const usati = new Set();
    return (Array.isArray(lista) ? lista : base)
      .map((s) => ({ p: intero(s && s.p, 0, 500, 0), a: azioni[s && s.a] ? s.a : ba }))
      .filter((s) => s.p > 0 && !usati.has(s.p) && usati.add(s.p))
      .sort((a, b) => a.p - b.p)
      .slice(0, 8);
  };

  const auto = {};
  for (const k of Object.keys(AUTO_TACCUINO)) {
    const x = (raw.auto || {})[k] || {};
    const b = d.auto[k];
    const chiavi = AUTO_TACCUINO[k].pos ? GRAVITA_MERITO : GRAVITA_TACCUINO;
    auto[k] = { on: x.on == null ? b.on : !!x.on, g: chiavi.includes(x.g) ? x.g : b.g, diretto: !!x.diretto };
  }
  const av = raw.avvisi || {}, an = raw.annunci || {};
  return {
    motivi: pulisciMotivi(raw.motivi, d.motivi, GRAVITA_TACCUINO, "lieve"),
    motiviPos: pulisciMotivi(raw.motiviPos, d.motiviPos, GRAVITA_MERITO, "bravo"),
    gravita: pulisciGravita(raw.gravita, d.gravita, GRAVITA_TACCUINO),
    gravitaPos: pulisciGravita(raw.gravitaPos, d.gravitaPos, GRAVITA_MERITO),
    soglie: pulisciSoglie(raw.soglie, d.soglie, AZIONI_TACCUINO, "avviso"),
    soglieMerito: pulisciSoglie(raw.soglieMerito, d.soglieMerito, AZIONI_MERITO, "menzione"),
    scadenza: intero(raw.scadenza, 0, 3650, d.scadenza),
    scadenzaPos: intero(raw.scadenzaPos, 0, 3650, d.scadenzaPos),
    azzera: raw.azzera == null ? d.azzera : !!raw.azzera,
    auto,
    avvisi: { capi: !!av.capi, membroPos: !!av.membroPos }, // i richiami non arrivano MAI al membro
    annunci: {
      promozioni: an.promozioni == null ? d.annunci.promozioni : !!an.promozioni,
      menzioni: an.menzioni == null ? d.annunci.menzioni : !!an.menzioni,
      meriti: an.meriti == null ? d.annunci.meriti : !!an.meriti, // ogni merito aggiunto da un capo
      meritiBot: an.meritiBot == null ? d.annunci.meritiBot : !!an.meritiBot, // meriti proposti dal bot
    },
  };
}

async function leggiTaccuino(env) {
  const t = (await leggiJson(env, "taccuino", null)) || {};
  return {
    avvio: t.avvio || 0,
    seg: Array.isArray(t.seg) ? t.seg : [],
    dec: Array.isArray(t.dec) ? t.dec : [],
    prop: Array.isArray(t.prop) ? t.prop : [],
    visti: t.visti && typeof t.visti === "object" ? t.visti : {},
  };
}

async function salvaTaccuino(env, tac) {
  tac.seg = tac.seg.slice(-3000);
  tac.dec = tac.dec.slice(-1000);
  tac.prop = tac.prop.slice(-300);
  const limite = Date.now() - 400 * DAY;
  for (const [k, t] of Object.entries(tac.visti)) if (t < limite) delete tac.visti[k];
  await env.STORICO.put("taccuino", JSON.stringify(tac));
}

const idCasuale = () => crypto.randomUUID().replace(/-/g, "").slice(0, 10);
const dataBreve = (t) => new Date(t).toLocaleDateString("it-IT", { day: "numeric", month: "short", timeZone: "Europe/Rome" });

// Trova un motivo (fra richiami e meriti); se è stato eliminato usa il nome della proposta automatica
function motivoTaccuino(conf, id) {
  const n = conf.motivi.find((m) => m.id === id);
  if (n) return { ...n, pos: false };
  const p = conf.motiviPos.find((m) => m.id === id);
  if (p) return { ...p, pos: true };
  const a = AUTO_TACCUINO[id];
  return { id, e: a ? (a.pos ? "🌟" : "🤖") : "📝", n: a ? a.n : "Motivo eliminato", g: a && a.pos ? "bravo" : "lieve", pos: !!(a && a.pos) };
}

// Punti di ogni membro, separati: richiami (punti) e merito. Contano solo le segnalazioni non scadute e,
// se "azzera" è attivo, quelle dopo l'ultima decisione dello stesso tipo («Non ancora» non azzera).
function schedeTaccuino(tac, conf, now) {
  const scadN = conf.scadenza ? now - conf.scadenza * DAY : 0;
  const scadP = conf.scadenzaPos ? now - conf.scadenzaPos * DAY : 0;
  const per = {};
  const prendi = (tag, n) => per[tag] || (per[tag] = { tag, n, seg: [], dec: [], punti: 0, merito: 0 });
  for (const d of tac.dec) prendi(d.tag, d.n).dec.push(d);
  for (const s of tac.seg) prendi(s.tag, s.n).seg.push({ ...s });
  for (const x of Object.values(per)) {
    x.seg.sort((a, b) => b.t - a.t);
    x.dec.sort((a, b) => b.t - a.t);
    const decN = x.dec.filter((y) => !y.pos), decP = x.dec.filter((y) => y.pos);
    const azN = conf.azzera && decN.length ? decN[0].t : 0;
    const azP = conf.azzera ? (decP.find((y) => y.esito !== "nonancora") || {}).t || 0 : 0;
    for (const s of x.seg) {
      s.scaduta = s.t < (s.pos ? scadP : scadN);
      s.azzerata = !s.scaduta && s.t <= (s.pos ? azP : azN);
      s.attiva = !s.scaduta && !s.azzerata;
      if (s.attiva) s.pos ? (x.merito += s.p) : (x.punti += s.p);
    }
    x.livello = conf.soglie.filter((s) => s.p <= x.punti).pop() || null;
    x.prossima = conf.soglie.find((s) => s.p > x.punti) || null;
    x.livelloM = conf.soglieMerito.filter((s) => s.p <= x.merito).pop() || null;
    x.prossimaM = conf.soglieMerito.find((s) => s.p > x.merito) || null;
    const ultN = x.seg.find((s) => s.attiva && !s.pos), ultP = x.seg.find((s) => s.attiva && s.pos);
    x.daDecidere = !!(x.livello && ultN && (!decN[0] || decN[0].t < ultN.t));
    x.daPremiare = !!(x.livelloM && ultP && (!decP[0] || decP[0].t < ultP.t));
  }
  return per;
}

// Avvisi in privato quando un membro supera una nuova soglia (solo se attivati nelle impostazioni)
async function avvisiTaccuino(env, conf, x, membriClan, pos) {
  const liv = pos ? x.livelloM : x.livello;
  if (!liv) return;
  // al membro può arrivare SOLO il complimento per il merito; dei richiami non riceve mai nulla
  const verso = pos && conf.avvisi.membroPos;
  if (!verso && !conf.avvisi.capi) return;
  if (verso) {
    const id = await env.STORICO.get("tgdi:" + x.tag);
    if (id && (await env.STORICO.get("gestore:" + id)) === x.tag)
      await tg(env, "sendMessage", {
        chat_id: id,
        parse_mode: "HTML",
        text: `🌟 <b>Complimenti!</b>\nI capi del clan hanno notato il tuo impegno: continua così! 💪`,
      }).catch(() => {});
  }
  if (conf.avvisi.capi) {
    const ruoli = new Map(membriClan.map((m) => [m.tag, m.ruolo || m.role]));
    const lista = await env.STORICO.list({ prefix: "gestore:" }).catch(() => ({ keys: [] }));
    const testo = pos
      ? `📓 <b>Taccuino del clan</b>\n🌟 <b>${esc(x.n)}</b> ha raggiunto <b>${x.merito} punti merito</b> → ${esc(AZIONI_MERITO[liv.a])}.\nApri l'app (scheda Taccuino → Da premiare).`
      : `📓 <b>Taccuino del clan</b>\n⚠️ <b>${esc(x.n)}</b> ha raggiunto <b>${x.punti} punti</b> di richiami → ${esc(AZIONI_TACCUINO[liv.a])}.\nApri l'app (scheda Taccuino → Da decidere).`;
    for (const k of lista.keys.slice(0, 30)) {
      const tag = await env.STORICO.get(k.name);
      const ok = RUOLI_TACCUINO.includes(ruoli.get(tag)) && tag !== x.tag; // mai a chi è stato segnalato
      if (ok) await tg(env, "sendMessage", { chat_id: k.name.slice("gestore:".length), parse_mode: "HTML", text: testo }).catch(() => {});
    }
  }
}

// Aggiunge una segnalazione (richiamo o merito, lo decide il motivo) e manda gli avvisi se si passa una nuova soglia
async function aggiungiSegnalazione(env, tac, conf, membriClan, s) {
  const mot = motivoTaccuino(conf, s.mot);
  const pos = mot.pos;
  const chiavi = pos ? GRAVITA_MERITO : GRAVITA_TACCUINO;
  const g = chiavi.includes(s.g) ? s.g : mot.g;
  const prima = schedeTaccuino(tac, conf, Date.now())[s.tag] || {};
  const nuova = {
    id: idCasuale(),
    tag: s.tag,
    n: s.n,
    pos,
    mot: mot.id,
    me: mot.e,
    mn: mot.n,
    g,
    p: (pos ? conf.gravitaPos : conf.gravita)[g].p,
    nota: String(s.nota || "").trim().slice(0, 500),
    da: s.da,
    t: Date.now(),
    auto: !!s.auto,
  };
  tac.seg.push(nuova);
  const dopo = schedeTaccuino(tac, conf, Date.now())[s.tag];
  const lp = pos ? prima.livelloM : prima.livello, ld = dopo && (pos ? dopo.livelloM : dopo.livello);
  if (ld && (!lp || ld.p > lp.p)) await avvisiTaccuino(env, conf, dopo, membriClan, pos).catch(() => {});
  return nuova;
}

// Motivazioni pubbliche di uno o più meriti: emoji e nome del motivo, tranne «Altro». Mai note o punti.
const motivazioni = (segs) => [...new Set((segs || []).filter((x) => x && x.pos && !/^altro$/i.test(String(x.mn).trim())).map((x) => `${x.me} ${x.mn}`))];

// Annuncio nel gruppo di uno o più meriti appena aggiunti: nome, motivi (se non sono «Altro») e messaggio pubblico.
// Mai le note, mai i punti, mai chi l'ha segnalato. Solo per i meriti: i richiami non vanno MAI nel gruppo.
async function annunciaMeritoAggiunto(env, segs, messaggio) {
  segs = (Array.isArray(segs) ? segs : [segs]).filter((x) => x && x.pos);
  if (!segs.length || !idCanale(env)) return false;
  const mot = motivazioni(segs);
  const m = String(messaggio || "").trim().slice(0, 500);
  const testo =
    `👏 <b>Bravo ${esc(segs[0].n)}!</b>\n` +
    (mot.length === 1 ? `I capi gli riconoscono un merito: <b>${esc(mot[0])}</b>.` : mot.length ? `I capi gli riconoscono questi meriti:\n${mot.map((x) => "• " + esc(x)).join("\n")}` : "I capi gli riconoscono un merito per il suo impegno nel clan.") +
    (m ? `\n\n<i>${esc(m)}</i>` : "");
  const r = await invia(env, idCanale(env), testo);
  if (r && r.ok) segs.forEach((x) => (x.annunciato = true));
  return !!(r && r.ok);
}

// Annuncio nel gruppo per promozioni e menzioni (si accende/spegne in ⚙️ Impostazioni)
async function annunciaMerito(env, conf, n, esito, messaggio, mot) {
  const promo = esito === "anziano" || esito === "vice";
  if (!(promo ? conf.annunci.promozioni : conf.annunci.menzioni) || !idCanale(env)) return false;
  const testa = {
    anziano: `🎉 <b>Complimenti a ${esc(n)}!</b>\nÈ stato promosso ad <b>Anziano</b>.`,
    vice: `🎉 <b>Complimenti a ${esc(n)}!</b>\nÈ stato promosso a <b>Co-capo</b>.`,
    menzione: `🏅 <b>Menzione per ${esc(n)}!</b>\nI capi vogliono ringraziarlo per il suo impegno nel clan.`,
  }[esito];
  if (!testa) return false;
  const m = String(messaggio || "").trim().slice(0, 500);
  const righe = (mot || []).length ? `\n\n<b>Motivazioni:</b>\n${mot.map((x) => "• " + esc(x)).join("\n")}` : "";
  const r = await invia(env, idCanale(env), testa + righe + (m ? `\n\n<i>${esc(m)}</i>` : "") + "\n\nContinuate così! 💪");
  return !!(r && r.ok);
}

// Proposte automatiche del bot (dal Cron, ogni 5 minuti). Il capo le conferma o le scarta,
// a meno che nelle impostazioni sia scelto "aggiungi senza conferma".
async function autoTaccuino(env, membriClan, now) {
  if (!env.STORICO) return;
  const conf = confTaccuino(await leggiJson(env, "taccuino:conf", null));
  const A = conf.auto;
  if (!Object.values(A).some((x) => x.on)) return;
  const tac = await leggiTaccuino(env);
  let cambiato = false;
  if (!tac.avvio) {
    tac.avvio = now; // si parte da adesso: guerre e weekend di prima non vengono segnalati
    cambiato = true;
  }
  const inClan = new Map(membriClan.map((m) => [m.tag, m]));
  const nuove = [];
  const proponi = (tipo, chiave, tag, nota) => {
    if (tac.visti[chiave]) return;
    tac.visti[chiave] = now;
    cambiato = true;
    const m = inClan.get(tag);
    if (m) nuove.push({ tipo, tag, n: m.name, nota });
  };

  if (A.saltato.on || A.tre.on) {
    for (const g of (await leggiStorico(env)) || []) {
      if (g.fine < tac.avvio) continue;
      const nome = `${g.tipo === "cwl" ? "CWL" : "guerra"} contro ${g.avv}, ${dataBreve(g.fine)}`;
      for (const [tag, x] of Object.entries(g.membri)) {
        const s = x.d - x.f;
        if (A.saltato.on && s > 0) proponi("saltato", `war:${g.id}:${tag}`, tag, `${s === 1 ? "1 attacco saltato" : s + " attacchi saltati"} (${nome})`);
        if (A.tre.on && x.d > 0 && x.f === x.d && x.s === 3 * x.d) proponi("tre", `tre:${g.id}:${tag}`, tag, `${x.d === 1 ? "Attacco" : "Tutti i " + x.d + " attacchi"} a 3 stelle (${nome})`);
      }
    }
  }

  // Capitale: un controllo ogni 30 minuti basta (il weekend finisce una volta a settimana)
  if ((A.capitale.on || A.capcompleta.on) && now - (tac.visti["capitale:controllo"] || 0) >= 30 * 60000) {
    tac.visti["capitale:controllo"] = now;
    cambiato = true;
    const r = await coc("/capitalraidseasons?limit=1", env).catch(() => ({ ok: false }));
    const raid = r.ok && r.data.items && r.data.items[0];
    if (raid && raid.state === "ended" && parseTime(raid.endTime) >= tac.avvio) {
      const inizio = parseTime(raid.startTime), quando = dataBreve(parseTime(raid.endTime));
      const fatti = new Map((raid.members || []).map((m) => [m.tag, m]));
      const mov = ((await leggiJson(env, "movimenti", null)) || {}).membri || {};
      for (const m of membriClan) {
        const f = fatti.get(m.tag);
        if (A.capcompleta.on && f && f.attacks >= f.attackLimit + (f.bonusAttackLimit || 0))
          proponi("capcompleta", `capok:${raid.endTime}:${m.tag}`, m.tag, `Tutti i ${f.attacks} attacchi della Capitale usati (weekend finito il ${quando})`);
        if (!A.capitale.on || (f && f.attacks > 0)) continue;
        const x = mov[m.tag];
        if (x && !x.stima && x.dal > inizio) continue; // entrato a weekend già iniziato: non è colpa sua
        proponi("capitale", `cap:${raid.endTime}:${m.tag}`, m.tag, `Nessun attacco nella Capitale (weekend finito il ${quando})`);
      }
    }
  }

  // Migliori donatori: a inizio stagione le donazioni ripartono da zero; il bot lo vede dallo storico giornaliero
  if (A.donatori.on) {
    const snaps = await leggiSnap(env);
    for (let i = Math.max(1, snaps.length - 3); i < snaps.length; i++) {
      const prima = snaps[i - 1], dopo = snaps[i];
      const somma = (s) => Object.values(s.m).reduce((t, v) => t + (v[1] || 0), 0);
      const chiave = "donseason:" + prima.g;
      if (tac.visti[chiave] || Date.parse(dopo.g + "T12:00:00Z") < tac.avvio - DAY) continue;
      if (somma(prima) < 100 || somma(dopo) > somma(prima) * 0.5) continue;
      tac.visti[chiave] = now;
      cambiato = true;
      Object.entries(prima.m)
        .filter(([, v]) => v[1] > 0)
        .sort((a, b) => b[1][1] - a[1][1])
        .slice(0, 3)
        .forEach(([tag, v], k) => proponi("donatori", `don:${prima.g}:${tag}`, tag, `${k + 1}° donatore della stagione con ${num(v[1])} truppe donate`));
    }
  }

  if (A.scudo.on) {
    const [regole, don, sc] = await Promise.all([regoleScudi(env), leggiJson(env, "donatori", {}), leggiJson(env, "scudi", {})]);
    for (const m of membriClan) {
      const a = don[m.tag], b = sc[m.tag];
      const s = a && a.w && (!b || !b.w || a.t >= b.t) ? a : b && b.w ? b : null;
      if (!s) continue;
      const deve = regolaPerGiocatore(regole, m.tag, m.townHallLevel);
      const male = (deve === "verde" && s.w !== "in") || (deve === "rosso" && s.w !== "out");
      if (male) proponi("scudo", `scudo:${m.tag}:${deve}`, m.tag, `Scudo ${s.w === "in" ? "verde" : "rosso"}, ma deve essere ${deve}`);
      else
        for (const k of Object.keys(tac.visti))
          if (k.startsWith(`scudo:${m.tag}:`)) {
            delete tac.visti[k]; // sistemato: se lo sbaglia di nuovo verrà proposto di nuovo
            cambiato = true;
          }
    }
  }

  const membriBase = membriClan.map((m) => ({ tag: m.tag, nome: m.name, ruolo: m.role }));
  for (const x of nuove) {
    if (A[x.tipo].diretto) {
      const seg = await aggiungiSegnalazione(env, tac, conf, membriBase, { tag: x.tag, n: x.n, mot: x.tipo, g: A[x.tipo].g, nota: x.nota, da: "🤖 Bot", auto: true });
      if (seg.pos && conf.annunci.meritiBot) await annunciaMeritoAggiunto(env, seg).catch(() => {});
    }
    else tac.prop.push({ id: idCasuale(), tag: x.tag, n: x.n, mot: x.tipo, pos: AUTO_TACCUINO[x.tipo].pos, g: A[x.tipo].g, nota: x.nota, t: now });
  }
  if (cambiato) await salvaTaccuino(env, tac);
}

// Membri del clan con ruolo (lista breve, in memoria per 45 secondi)
async function membriBaseClan(env) {
  return inCache("membribase", 45000, async () => {
    const r = await coc("", env);
    if (!r.ok || !r.data.memberList) throw new ErroreCoc(r);
    return r.data.memberList.map((m) => ({ tag: m.tag, nome: m.name, ruolo: m.role, th: m.townHallLevel }));
  });
}

async function rispostaTaccuino(env, gestore, membri, extra) {
  const [tac, raw, mov] = await Promise.all([leggiTaccuino(env), leggiJson(env, "taccuino:conf", null), leggiJson(env, "movimenti", null)]);
  const conf = confTaccuino(raw);
  const per = schedeTaccuino(tac, conf, Date.now());
  const inClan = new Map(membri.map((m) => [m.tag, m]));
  const movM = (mov && mov.membri) || {};
  const schede = Object.values(per).map((x) => {
    const m = inClan.get(x.tag);
    return { ...x, n: m ? m.nome : x.n, ruolo: m ? m.ruolo : null, th: m ? m.th : null, nelClan: !!m };
  });
  return {
    gestore,
    conf,
    azioni: AZIONI_TACCUINO,
    azioniMerito: AZIONI_MERITO,
    esitiMerito: { ...ESITI_STORICI, ...ESITI_MERITO },
    automatiche: AUTO_TACCUINO,
    membri: membri.map((m) => ({ ...m, dal: movM[m.tag] ? movM[m.tag].dal : null })),
    schede,
    prop: tac.prop.map((p) => ({ ...p, motivo: motivoTaccuino(conf, p.mot) })).sort((a, b) => b.t - a.t),
    avvio: tac.avvio,
    haKv: !!env.STORICO,
    haGruppo: !!idCanale(env),
    ...(extra || {}),
  };
}

// Controlla con Supercell che il token API del gioco appartenga a quel tag
async function verificaTokenTag(env, tag, token) {
  token = String(token || "").trim();
  if (!token) return { errore: "Scrivi il token API del tuo profilo.", stato: 400 };
  const r = await fetch(API + "/players/" + encodeURIComponent(tag) + "/verifytoken", {
    method: "POST",
    headers: { Authorization: "Bearer " + env.COC_TOKEN, "content-type": "application/json" },
    body: JSON.stringify({ token }),
  });
  const v = await r.json().catch(() => ({}));
  if (r.status === 404) return { errore: "Giocatore non trovato.", stato: 404 };
  if (!r.ok) return { errore: messaggioCoc(r.status, v.reason), stato: 502 };
  if (v.status !== "ok") return { errore: "Token non valido: è scaduto o non è di questo profilo. Copialo di nuovo dal gioco e incollalo subito.", stato: 400 };
  return { ok: true };
}

// Collega un utente Telegram al suo profilo SOLO dopo la verifica del token: da qui in poi è lui, per tutto il bot
async function collegaVerificato(env, idTelegram, tag) {
  await env.STORICO.put("tg:" + idTelegram, tag);
  await env.STORICO.put("gestore:" + idTelegram, tag);
  await env.STORICO.put("tgdi:" + tag, String(idTelegram));
  MEMO.delete("membribase");
}

// Profilo verificato di un utente Telegram (null se non ha mai confermato con il token)
const profiloVerificato = (env, idTelegram) => (env.STORICO && idTelegram ? env.STORICO.get("gestore:" + idTelegram) : null);

// Verifica del profilo con il token API del gioco (vale per scudi e taccuino)
async function verificaGestore(env, utente, token) {
  if (!env.STORICO || !utente.id) return { errore: "Serve lo spazio KV STORICO e l'app aperta da Telegram.", stato: 400 };
  const tag = await env.STORICO.get("tg:" + utente.id);
  if (!tag) return { errore: "Collega prima il tuo profilo dalla scheda Io.", stato: 400 };
  const v = await verificaTokenTag(env, tag, token);
  if (v.errore) return v;
  await collegaVerificato(env, utente.id, tag);
  return { ok: true };
}

async function apiTaccuino(request, env, url, utente) {
  if (url.pathname === "/api/verifica" && request.method === "POST") {
    const corpo = await request.json().catch(() => ({}));
    const v = await verificaGestore(env, utente, corpo.token);
    if (v.errore) return json({ errore: v.errore }, v.stato);
    MEMO.delete("membribase");
  }
  if (!url.pathname.startsWith("/api/taccuino") && url.pathname !== "/api/verifica") return null;

  const membri = await membriBaseClan(env);
  const gestore = await gestoreTaccuino(env, utente, membri);
  // chi non è Capo o Co-capo verificato riceve solo il motivo del blocco, mai i dati
  if (!gestore.puo) {
    if (request.method === "POST" && url.pathname !== "/api/verifica") return json({ errore: "Il taccuino è riservato a Capo e Co-capi con il profilo verificato." }, 403);
    return json({ gestore });
  }
  if (request.method !== "POST") return json(await rispostaTaccuino(env, gestore, membri));

  const corpo = await request.json().catch(() => ({}));
  const tac = await leggiTaccuino(env);
  const conf = confTaccuino(await leggiJson(env, "taccuino:conf", null));
  const nome = (tag) => {
    const m = membri.find((x) => x.tag === tag);
    if (m) return m.nome;
    const s = tac.seg.find((x) => x.tag === tag) || tac.dec.find((x) => x.tag === tag);
    return s ? s.n : null;
  };
  let extra = null;

  if (url.pathname === "/api/taccuino/segnala") {
    const tag = normTag(String(corpo.tag || ""));
    const n = nome(tag);
    if (!n) return json({ errore: "Membro non trovato." }, 404);
    // uno o più motivi insieme (tutti dello stesso tipo del primo: meriti oppure richiami)
    const ids = [...new Set((Array.isArray(corpo.mots) && corpo.mots.length ? corpo.mots : [corpo.mot]).map((x) => String(x || "")).filter(Boolean))].slice(0, 10);
    if (!ids.length) return json({ errore: "Scegli almeno un motivo." }, 400);
    const pos = motivoTaccuino(conf, ids[0]).pos;
    const segs = [];
    for (const id of ids.filter((x) => motivoTaccuino(conf, x).pos === pos))
      segs.push(await aggiungiSegnalazione(env, tac, conf, membri, { tag, n, mot: id, g: corpo.g, nota: corpo.nota, da: gestore.nome }));
    const premia = pos && ESITI_MERITO[corpo.premia] && corpo.premia !== "nonancora" ? corpo.premia : null;
    let annunciato = false;
    if (premia) {
      // premia subito: registra la decisione e annuncia la promozione/menzione con le motivazioni
      const x = schedeTaccuino(tac, conf, Date.now())[tag] || { merito: 0, livelloM: null };
      const messaggio = String(corpo.messaggio || "").trim().slice(0, 500);
      annunciato = corpo.annuncio ? await annunciaMerito(env, conf, n, premia, messaggio, motivazioni(segs)) : false;
      tac.dec.push({ id: idCasuale(), tag, n, pos: true, a: x.livelloM ? x.livelloM.a : "menzione", esito: premia, punti: x.merito, nota: String(corpo.nota || "").trim().slice(0, 500), messaggio, annunciato, da: gestore.nome, t: Date.now() + 1 });
      if (annunciato) segs.forEach((y) => (y.annunciato = true));
    } else if (pos && corpo.annuncio && conf.annunci.meriti) annunciato = await annunciaMeritoAggiunto(env, segs, corpo.messaggio);
    extra = { annunciato, premiato: premia };
  } else if (url.pathname === "/api/taccuino/cancella") {
    const id = String(corpo.id || "");
    tac.seg = tac.seg.filter((x) => x.id !== id);
    tac.dec = tac.dec.filter((x) => x.id !== id);
  } else if (url.pathname === "/api/taccuino/decidi") {
    const tag = normTag(String(corpo.tag || ""));
    const n = nome(tag);
    if (!n) return json({ errore: "Membro non trovato." }, 404);
    const x = schedeTaccuino(tac, conf, Date.now())[tag] || { punti: 0, merito: 0, livello: null, livelloM: null };
    const nota = String(corpo.nota || "").trim().slice(0, 500);
    if (corpo.pos) {
      const esito = ESITI_MERITO[corpo.esito] ? corpo.esito : "menzione";
      const messaggio = String(corpo.messaggio || "").trim().slice(0, 500);
      const annunciato = esito !== "nonancora" && corpo.annuncio ? await annunciaMerito(env, conf, n, esito, messaggio) : false;
      tac.dec.push({ id: idCasuale(), tag, n, pos: true, a: x.livelloM ? x.livelloM.a : "menzione", esito, punti: x.merito, nota, messaggio, annunciato, da: gestore.nome, t: Date.now() });
      extra = { annunciato };
    } else
      tac.dec.push({
        id: idCasuale(),
        tag,
        n,
        a: AZIONI_TACCUINO[corpo.a] ? corpo.a : x.livello ? x.livello.a : "valuta",
        esito: corpo.esito === "perdonato" ? "perdonato" : "fatto",
        punti: x.punti,
        nota,
        da: gestore.nome,
        t: Date.now(),
      });
  } else if (url.pathname === "/api/taccuino/proposta") {
    const p = tac.prop.find((x) => x.id === String(corpo.id || ""));
    if (!p) return json({ errore: "Proposta non trovata: forse l'ha già gestita un altro capo." }, 404);
    tac.prop = tac.prop.filter((x) => x !== p);
    if (corpo.ok) {
      const seg = await aggiungiSegnalazione(env, tac, conf, membri, { tag: p.tag, n: nome(p.tag) || p.n, mot: p.mot, g: corpo.g || p.g, nota: p.nota, da: gestore.nome + " (proposta del bot)", auto: true });
      extra = { annunciato: seg.pos && conf.annunci.meritiBot ? await annunciaMeritoAggiunto(env, seg) : false };
    }
  } else if (url.pathname === "/api/taccuino/conf") {
    const nuova = confTaccuino(corpo.conf);
    await env.STORICO.put("taccuino:conf", JSON.stringify({ ...nuova, da: gestore.nome, quando: Date.now() }));
  } else if (url.pathname !== "/api/verifica") return json({ errore: "Non trovato." }, 404);

  if (url.pathname !== "/api/taccuino/conf" && url.pathname !== "/api/verifica") await salvaTaccuino(env, tac);
  return json(await rispostaTaccuino(env, gestore, membri, extra));
}

// ----- Comando /app -----

let BOT_USER = "";
async function nomeBot(env) {
  if (!BOT_USER) {
    const r = await tg(env, "getMe", {});
    BOT_USER = r.ok ? r.result.username : "";
  }
  return BOT_USER;
}

async function cmdApp(env, args, msg) {
  const testo = "📱 <b>App del clan</b>\nClassifica live, guerra in tempo reale, scudi di guerra, grafici, regole e profilo di ogni membro.";
  if (msg && msg.chat.type === "private" && ORIGIN)
    return { testo, bottoni: [[{ text: "📱 Apri l'app", web_app: { url: ORIGIN + "/app" } }]] };
  const bot = await nomeBot(env);
  if (!bot) return testo + "\n\nScrivimi in privato e usa /app.";
  return { testo, bottoni: [[{ text: "📱 Apri l'app", url: `https://t.me/${bot}?startapp=clan` }]] };
}

// ---------- Worker ----------

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    ORIGIN = url.origin;

    // Disegno SVG della card /anno, scaricato dal convertitore in PNG (protetto da firma)
    if (url.pathname === "/card.svg") {
      const tag = normTag(url.searchParams.get("tag") || "");
      if (url.searchParams.get("sig") !== (await firmaCard(env, tag))) return new Response("no", { status: 403 });
      const r = await giocatore(tag, env);
      if (!r.ok) return new Response("non trovato", { status: 404 });
      return new Response(svgAnno(datiAnno(r.data)), {
        headers: { "content-type": "image/svg+xml; charset=utf-8", "cache-control": "no-store" },
      });
    }

    if (url.pathname === "/app")
      return new Response(APP_HTML, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-cache" } });
    if (url.pathname.startsWith("/api/")) return apiApp(request, env, url);

    if (url.pathname === "/webhook" && request.method === "POST") {
      if (request.headers.get("X-Telegram-Bot-Api-Secret-Token") !== (await segreto(env)))
        return new Response("no", { status: 403 });
      const update = await request.json();
      // message = gruppo o privato, channel_post = canale
      const msg = update.message || update.channel_post;
      if (msg) ctx.waitUntil(gestisciMessaggio(env, msg));
      return new Response("ok");
    }

    if (url.pathname === "/setup") return setup(env, url.origin);

    // Manda a mano un messaggio nel canale aprendo un indirizzo, per esempio:
    //   /invia?cosa=pannello&chat=<TG_CHAT_ID>
    //   /invia?cosa=regole&chat=<TG_CHAT_ID>              (poi fissa il messaggio nel canale)
    //   /invia?cosa=anno&arg=%23TAG&chat=<TG_CHAT_ID>     (%23 = #)
    if (url.pathname === "/invia") {
      const cosa = (url.searchParams.get("cosa") || "cwl").toLowerCase();
      const arg = url.searchParams.get("arg") || "";
      const chat = (url.searchParams.get("chat") || "").replace(/[^0-9-]/g, "");
      if (!idCanale(env) || chat !== idCanale(env))
        return pagina("❌ Manca l'ID del canale", "<p>Aggiungi alla fine dell'indirizzo <code>&amp;chat=</code> seguito dall'ID del canale (lo stesso salvato in TG_CHAT_ID).</p>");
      const fn = COMANDI[cosa];
      if (!fn || ["aiuto", "help", "collega", "app"].includes(cosa))
        return pagina("❌ Comando sconosciuto", `<p>Usa <code>cosa=</code> con uno di questi: ${Object.keys(COMANDI).filter((k) => !["aiuto", "help", "collega", "app"].includes(k)).join(", ")}.</p>`);
      let testo;
      try {
        testo = await fn(env, arg, null);
      } catch (e) {
        return pagina("❌ Errore", "<p>Non sono riuscito a leggere i dati del clan. Riprova tra poco.</p>");
      }
      const r = await rispondi(env, chat, testo);
      if (typeof testo !== "string") testo = testo.testo;
      return pagina(
        r.ok ? "✅ Messaggio inviato nel canale" : "❌ Telegram ha rifiutato il messaggio",
        `<pre style="white-space:pre-wrap;background:#f3f3f3;padding:12px;border-radius:8px">${testo.replace(/<[^>]+>/g, "")}</pre>`
      );
    }

    return paginaStato(env, url.origin);
  },

  async scheduled(event, env, ctx) {
    if (!env.TG_BOT_TOKEN || !env.TG_CHAT_ID || !env.COC_TOKEN) return;
    ctx.waitUntil(controllaGuerra(env, event.scheduledTime));
    ctx.waitUntil(controllaCwl(env, event.scheduledTime));
    ctx.waitUntil(controllaCapitale(env, event.scheduledTime));
    ctx.waitUntil(registraSnapshot(env, event.scheduledTime).catch(() => {}));
    ctx.waitUntil(aggiornaDonatori(env).catch(() => {}));
  },
};