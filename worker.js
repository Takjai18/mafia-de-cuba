/**
 * Mafia de Cuba (古巴黑手黨・午夜雪茄盒) — Mode C Single Worker + Static Assets + Durable Objects
 * Authoritative Game Engine + WebSocket Room Coordinator
 */

export const GAME_CONFIG = {
  MIN_PLAYERS: 5,
  MAX_PLAYERS: 16,
  GODFATHER_MAX_POCKET: 5,
  CLEANER_WINDOW_MS: 6500,
  DEFAULT_DISCUSSION_SEC: 300,
  ROOM_CODE_CHARS: "ABCDEFGHJKLMNPQRSTUVWXYZ23456789",
  // Official 6-12 setup table + 5p official variant + 13-16p fellowship scaling
  SETUP_TABLE: {
    5:  { diamonds: 15, loyal: 1, agent: 1, driver: 0, jokers: 0 },
    6:  { diamonds: 15, loyal: 1, agent: 1, driver: 1, jokers: 0 },
    7:  { diamonds: 15, loyal: 2, agent: 1, driver: 1, jokers: 0 },
    8:  { diamonds: 15, loyal: 3, agent: 1, driver: 1, jokers: 1 },
    9:  { diamonds: 15, loyal: 4, agent: 1, driver: 1, jokers: 1 },
    10: { diamonds: 15, loyal: 4, agent: 2, driver: 1, jokers: 1 },
    11: { diamonds: 15, loyal: 4, agent: 2, driver: 2, jokers: 2 },
    12: { diamonds: 15, loyal: 5, agent: 2, driver: 2, jokers: 2 },
    13: { diamonds: 18, loyal: 5, agent: 2, driver: 2, jokers: 2 },
    14: { diamonds: 18, loyal: 6, agent: 2, driver: 2, jokers: 2 },
    15: { diamonds: 18, loyal: 6, agent: 3, driver: 3, jokers: 3 },
    16: { diamonds: 20, loyal: 7, agent: 3, driver: 3, jokers: 3 }
  }
};

export const ROLES = {
  GODFATHER: "GODFATHER",
  THIEF: "THIEF",
  LOYAL: "LOYAL",
  AGENT: "AGENT",
  DRIVER: "DRIVER",
  STREET_URCHIN: "STREET_URCHIN",
  CLEANER: "CLEANER",
  DIAMOND_LOVER: "DIAMOND_LOVER",
  TRAITOR: "TRAITOR",
  MINION: "MINION",
  REVOLUTIONARY: "REVOLUTIONARY",
  CROOKED_LAWYER: "CROOKED_LAWYER"
};

export const PHASES = {
  LOBBY: "LOBBY",
  GODFATHER_SETUP: "GODFATHER_SETUP",
  PASSING_BOX: "PASSING_BOX",
  INVESTIGATION: "INVESTIGATION",
  CLEANER_WINDOW: "CLEANER_WINDOW",
  DIAMOND_LOVER_TIE: "DIAMOND_LOVER_TIE",
  SETTLEMENT: "SETTLEMENT"
};

export function createDefaultSettings() {
  return {
    feltBagEnabled: true,
    useCleaner: false,
    cleanerKillsExpansionTargets: true,
    useDiamondLover: false,
    useTraitor: false,
    revolutionariesCount: 0, // 0, 1, or 2
    useCrookedLawyer: false,
    useFakeDiamond: false,
    fellowshipCleanNaming: false,
    discussionSec: GAME_CONFIG.DEFAULT_DISCUSSION_SEC,
    jokerOverride: null // null = official table, or integer 0..4
  };
}

export function buildBoxSetup(playerCount, settings) {
  const clamped = Math.max(GAME_CONFIG.MIN_PLAYERS, Math.min(GAME_CONFIG.MAX_PLAYERS, playerCount));
  const base = GAME_CONFIG.SETUP_TABLE[clamped] || GAME_CONFIG.SETUP_TABLE[8];

  let loyal = base.loyal;
  let agent = base.agent;
  let driver = base.driver;
  let jokers = settings.jokerOverride !== null && settings.jokerOverride !== undefined
    ? Math.max(0, Math.min(4, Number(settings.jokerOverride)))
    : base.jokers;

  const tokens = [];
  let hasFakeDiamond = false;

  // Apply replacements following official Revolucion & Base Variant rules
  if (settings.useCleaner && loyal > 0) {
    loyal--;
    tokens.push(ROLES.CLEANER);
  }
  if (settings.useDiamondLover && loyal > 0) {
    loyal--;
    tokens.push(ROLES.DIAMOND_LOVER);
  }
  if (settings.useTraitor) {
    if (agent > 0) agent--;
    else if (loyal > 0) loyal--;
    tokens.push(ROLES.TRAITOR);
    if (clamped >= 9 && loyal > 0) {
      loyal--;
      tokens.push(ROLES.MINION);
    }
    // Official rule: No Joker is used when Traitor is active
    jokers = 0;
  }

  const revCount = Math.max(0, Math.min(2, Number(settings.revolutionariesCount) || 0));
  for (let i = 0; i < revCount; i++) {
    if (agent > 0) {
      agent--;
      tokens.push(ROLES.REVOLUTIONARY);
    } else if (loyal > 1) {
      loyal--;
      tokens.push(ROLES.REVOLUTIONARY);
    }
  }

  if (settings.useCrookedLawyer) {
    if (driver > 0) {
      driver--;
      tokens.push(ROLES.CROOKED_LAWYER);
    } else if (loyal > 1) {
      loyal--;
      tokens.push(ROLES.CROOKED_LAWYER);
    }
  }

  if (settings.useFakeDiamond) {
    if (agent > 0) agent--;
    else if (loyal > 0) loyal--;
    hasFakeDiamond = true;
  }

  for (let i = 0; i < loyal; i++) tokens.push(ROLES.LOYAL);
  for (let i = 0; i < agent; i++) tokens.push(ROLES.AGENT);
  for (let i = 0; i < driver; i++) tokens.push(ROLES.DRIVER);

  return {
    totalDiamonds: base.diamonds,
    tokens,
    hasFakeDiamond,
    jokers
  };
}

/**
 * Pure deterministic game engine used by both MafiaCubaRoom Durable Object and headless fuzz tests.
 */
export class MafiaCubaEngine {
  constructor(roomCode = "CUBA") {
    this.state = {
      roomCode,
      phase: PHASES.LOBBY,
      roundNumber: 0,
      hostId: null,
      settings: createDefaultSettings(),
      players: [], // { id, name, isSpectator, connected, seatIndex }
      seats: [],   // array of playerIds in clockwise order; seats[0] = original Godfather
      godfatherId: null,
      activeBossId: null,
      isTraitorBoss: false,
      totalDiamonds: 15,
      godfatherPocketed: 0,
      boxDiamonds: 15,
      boxHasFakeDiamond: false,
      boxTokens: [],
      initialBoxTokens: [],
      boxDiamondsReturned: 0,
      boxHasFakeDiamondReturned: false,
      boxTokensReturned: [],
      boxCursor: 1, // index in seats currently holding box during PASSING_BOX
      feltBagDiscarded: null,
      jokersInitial: 0,
      jokersRemaining: 0,
      recoveredDiamonds: 0,
      activeBossRecovered: 0,
      firstRealAccusationDone: false,
      crookedLawyerAlliance: null, // 'LOYAL' | 'URCHIN' | 'ELIMINATED' | null
      playerData: {}, // playerId -> secret & public round state
      pendingAccusation: null, // { targetId, startedAt, expiresAt }
      diamondLoverTie: null,   // { loverId, candidates: [{ id, name, diamonds, isBoss }] }
      timer: { running: false, remainingSec: GAME_CONFIG.DEFAULT_DISCUSSION_SEC, updatedAt: 0 },
      logs: [], // { ts, text, type }
      settlement: null
    };
  }

  _log(text, type = "info") {
    this.state.logs.push({ ts: Date.now(), text, type });
    if (this.state.logs.length > 80) this.state.logs.shift();
  }

  addOrReconnectPlayer({ id, name, isSpectator = false }) {
    const cleanName = String(name || "").trim().slice(0, 18) || "神秘嘉賓";
    let p = this.state.players.find(x => x.id === id);
    if (p) {
      p.connected = true;
      if (this.state.phase === PHASES.LOBBY && cleanName) p.name = cleanName;
      return { ok: true, player: p, reconnected: true };
    }
    if (!isSpectator && this.state.phase !== PHASES.LOBBY) {
      // Allow late joiners as spectators so they can watch on phone
      isSpectator = true;
    }
    const activeCount = this.state.players.filter(x => !x.isSpectator).length;
    if (!isSpectator && activeCount >= GAME_CONFIG.MAX_PLAYERS) {
      return { ok: false, error: `房間已滿（最多 ${GAME_CONFIG.MAX_PLAYERS} 位玩家），可改用旁觀/大螢幕模式加入。` };
    }
    p = { id, name: cleanName, isSpectator: !!isSpectator, connected: true };
    this.state.players.push(p);
    if (!this.state.hostId && !p.isSpectator) {
      this.state.hostId = p.id;
    } else if (!this.state.hostId) {
      this.state.hostId = p.id;
    }
    this._log(`${p.name} ${p.isSpectator ? "以大螢幕/旁觀者身份" : ""}進入了哈瓦那俱樂部。`, "join");
    return { ok: true, player: p, reconnected: false };
  }

  setDisconnected(id) {
    const p = this.state.players.find(x => x.id === id);
    if (p) p.connected = false;
  }

  removePlayer(actorId, targetId) {
    if (actorId !== this.state.hostId) return { ok: false, error: "只有房主可以移除玩家。" };
    if (this.state.phase !== PHASES.LOBBY) return { ok: false, error: "遊戲進行中不能移除玩家，請先結束本局。" };
    this.state.players = this.state.players.filter(x => x.id !== targetId);
    if (this.state.hostId === targetId) {
      this.state.hostId = this.state.players[0]?.id || null;
    }
    if (this.state.godfatherId === targetId) {
      this.state.godfatherId = null;
    }
    return { ok: true };
  }

  moveSeat(actorId, targetId, delta) {
    if (actorId !== this.state.hostId) return { ok: false, error: "只有房主可以調整座位順序。" };
    if (this.state.phase !== PHASES.LOBBY) return { ok: false, error: "只能在等候室調整座位。" };
    const active = this.state.players.filter(p => !p.isSpectator);
    const idx = active.findIndex(p => p.id === targetId);
    if (idx < 0) return { ok: false, error: "找不到該玩家。" };
    const newIdx = (idx + delta + active.length) % active.length;
    const item = active[idx];
    active.splice(idx, 1);
    active.splice(newIdx, 0, item);
    const specs = this.state.players.filter(p => p.isSpectator);
    this.state.players = [...active, ...specs];
    return { ok: true };
  }

  updateSettings(actorId, patch) {
    if (actorId !== this.state.hostId) return { ok: false, error: "只有房主可以修改設定。" };
    if (this.state.phase !== PHASES.LOBBY && !patch._allowMidGame) {
      return { ok: false, error: "角色規則請於等候室調整。" };
    }
    const allowed = [
      "feltBagEnabled", "useCleaner", "cleanerKillsExpansionTargets",
      "useDiamondLover", "useTraitor", "revolutionariesCount",
      "useCrookedLawyer", "useFakeDiamond", "fellowshipCleanNaming",
      "discussionSec", "jokerOverride"
    ];
    for (const k of allowed) {
      if (patch[k] !== undefined) {
        this.state.settings[k] = patch[k];
      }
    }
    if (patch.godfatherId !== undefined) {
      this.state.godfatherId = patch.godfatherId || null;
    }
    return { ok: true };
  }

  startGame(actorId, chosenGodfatherId = null) {
    if (actorId !== this.state.hostId) return { ok: false, error: "只有房主可以開始遊戲。" };
    const active = this.state.players.filter(p => !p.isSpectator);
    if (active.length < GAME_CONFIG.MIN_PLAYERS) {
      return { ok: false, error: `最少需要 ${GAME_CONFIG.MIN_PLAYERS} 位玩家才可開始（現有 ${active.length} 位）。` };
    }
    if (active.length > GAME_CONFIG.MAX_PLAYERS) {
      return { ok: false, error: `最多支援 ${GAME_CONFIG.MAX_PLAYERS} 位玩家。` };
    }

    let gfId = chosenGodfatherId || this.state.godfatherId;
    if (!gfId || !active.some(p => p.id === gfId)) {
      gfId = active[Math.floor(Math.random() * active.length)].id;
    }

    // Rotate active players so Godfather is at seats[0], preserving clockwise order
    const gfIndex = active.findIndex(p => p.id === gfId);
    const orderedSeats = [...active.slice(gfIndex), ...active.slice(0, gfIndex)].map(p => p.id);

    const setup = buildBoxSetup(orderedSeats.length, this.state.settings);

    this.state.roundNumber += 1;
    this.state.phase = PHASES.GODFATHER_SETUP;
    this.state.seats = orderedSeats;
    this.state.godfatherId = gfId;
    this.state.activeBossId = gfId;
    this.state.isTraitorBoss = false;
    this.state.totalDiamonds = setup.totalDiamonds;
    this.state.godfatherPocketed = 0;
    this.state.boxDiamonds = setup.totalDiamonds;
    this.state.boxHasFakeDiamond = setup.hasFakeDiamond;
    this.state.boxTokens = [...setup.tokens];
    this.state.initialBoxTokens = [...setup.tokens];
    this.state.boxDiamondsReturned = 0;
    this.state.boxHasFakeDiamondReturned = false;
    this.state.boxTokensReturned = [];
    this.state.boxCursor = 1;
    this.state.feltBagDiscarded = null;
    this.state.jokersInitial = setup.jokers;
    this.state.jokersRemaining = setup.jokers;
    this.state.recoveredDiamonds = 0;
    this.state.activeBossRecovered = 0;
    this.state.firstRealAccusationDone = false;
    this.state.crookedLawyerAlliance = null;
    this.state.pendingAccusation = null;
    this.state.diamondLoverTie = null;
    this.state.settlement = null;
    this.state.timer = {
      running: false,
      remainingSec: Number(this.state.settings.discussionSec) || GAME_CONFIG.DEFAULT_DISCUSSION_SEC,
      updatedAt: Date.now()
    };

    this.state.playerData = {};
    for (const pid of orderedSeats) {
      this.state.playerData[pid] = {
        role: pid === gfId ? ROLES.GODFATHER : null,
        realDiamonds: 0,
        hasFakeDiamond: false,
        usedFakeDiamond: false,
        eliminated: false,
        revealed: pid === gfId,
        hasJoker: false,
        feltBagDiscarded: null,
        boxMemoryBefore: null,
        boxMemoryAfter: null,
        accusedCount: 0
      };
    }

    const gfName = this._name(gfId);
    this._log(`第 ${this.state.roundNumber} 局開始！由 ${gfName} 擔任教父，正暗中點算雪茄盒內的 ${setup.totalDiamonds} 顆鑽石……`, "phase");
    return { ok: true };
  }

  godfatherLockBox(actorId, pocketCount) {
    if (this.state.phase !== PHASES.GODFATHER_SETUP) {
      return { ok: false, error: "目前並非教父準備階段。" };
    }
    if (actorId !== this.state.godfatherId && actorId !== this.state.hostId) {
      return { ok: false, error: "只有教父可以封盒傳遞。" };
    }
    const n = Math.floor(Number(pocketCount));
    if (Number.isNaN(n) || n < 0 || n > GAME_CONFIG.GODFATHER_MAX_POCKET || n > this.state.totalDiamonds) {
      return { ok: false, error: `教父只可暗藏 0 至 ${GAME_CONFIG.GODFATHER_MAX_POCKET} 顆鑽石。` };
    }
    this.state.godfatherPocketed = n;
    this.state.boxDiamonds = this.state.totalDiamonds - n;
    this.state.phase = PHASES.PASSING_BOX;
    this.state.boxCursor = 1;
    this._log(`教父接聽了總統電話，將雪茄盒順時針交給首位家族成員 ${this._name(this.state.seats[1])}。`, "phase");
    return { ok: true };
  }

  pickFromBox(actorId, { action, token = null, realDiamonds = 0, takeFakeDiamond = false, discardToken = null }) {
    if (this.state.phase !== PHASES.PASSING_BOX) {
      return { ok: false, error: "目前並非傳遞雪茄盒階段。" };
    }
    const currentId = this.state.seats[this.state.boxCursor];
    if (actorId !== currentId) {
      return { ok: false, error: "雪茄盒目前不在你手中。" };
    }

    const pd = this.state.playerData[currentId];
    const isFirst = this.state.boxCursor === 1;
    const isLast = this.state.boxCursor === this.state.seats.length - 1;

    // Record exact box contents upon receiving
    const beforeSnapshot = {
      diamonds: this.state.boxDiamonds,
      hasFakeDiamond: this.state.boxHasFakeDiamond,
      tokens: [...this.state.boxTokens]
    };

    // Validate optional Felt Bag discard for seat 1 (cannot discard diamonds)
    let discarded = null;
    if (discardToken) {
      if (!isFirst || !this.state.settings.feltBagEnabled) {
        return { ok: false, error: "只有首家在開啟黑絨布袋規則時才可棄置角色籌碼。" };
      }
      const dIdx = this.state.boxTokens.indexOf(discardToken);
      if (dIdx < 0) {
        return { ok: false, error: "盒內找不到你想放入黑絨布袋的角色籌碼。" };
      }
      discarded = discardToken;
    }

    // Work on temporary copies before committing atomically
    let nextTokens = [...this.state.boxTokens];
    let nextDiamonds = this.state.boxDiamonds;
    let nextFake = this.state.boxHasFakeDiamond;

    if (discarded) {
      const idx = nextTokens.indexOf(discarded);
      nextTokens.splice(idx, 1);
    }

    const boxIsEmptyAfterDiscard = nextDiamonds === 0 && !nextFake && nextTokens.length === 0;

    let assignedRole = null;
    let takenReal = 0;
    let takenFake = false;

    if (action === "TOKEN") {
      const tIdx = nextTokens.indexOf(token);
      if (tIdx < 0) {
        return { ok: false, error: "盒內沒有該角色籌碼，請重新選擇。" };
      }
      nextTokens.splice(tIdx, 1);
      assignedRole = token;
    } else if (action === "DIAMONDS") {
      const r = Math.floor(Number(realDiamonds) || 0);
      const f = !!takeFakeDiamond;
      if (r < 0 || r > nextDiamonds) {
        return { ok: false, error: "所選鑽石數量超出盒內現有數量。" };
      }
      if (f && !nextFake) {
        return { ok: false, error: "盒內已沒有假鑽石。" };
      }
      if (r === 0 && !f) {
        return { ok: false, error: "請至少拿取 1 顆真鑽石或假鑽石。" };
      }
      nextDiamonds -= r;
      if (f) nextFake = false;
      takenReal = r;
      takenFake = f;
      assignedRole = r > 0 ? ROLES.THIEF : ROLES.STREET_URCHIN;
    } else if (action === "NOTHING") {
      if (!boxIsEmptyAfterDiscard && !isLast) {
        return { ok: false, error: "盒內仍有物品，禁止空手而回！（僅限空盒或最後一位玩家可成為街童）" };
      }
      assignedRole = ROLES.STREET_URCHIN;
    } else {
      return { ok: false, error: "無效的操作選項。" };
    }

    // Commit atomically
    this.state.boxTokens = nextTokens;
    this.state.boxDiamonds = nextDiamonds;
    this.state.boxHasFakeDiamond = nextFake;
    if (discarded) {
      this.state.feltBagDiscarded = discarded;
      pd.feltBagDiscarded = discarded;
    }
    pd.role = assignedRole;
    pd.realDiamonds = takenReal;
    pd.hasFakeDiamond = takenFake;
    pd.boxMemoryBefore = beforeSnapshot;
    pd.boxMemoryAfter = {
      diamonds: nextDiamonds,
      hasFakeDiamond: nextFake,
      tokens: [...nextTokens]
    };

    const nextCursor = this.state.boxCursor + 1;
    if (nextCursor < this.state.seats.length) {
      this.state.boxCursor = nextCursor;
      this._log(`${this._name(currentId)} 合上雪茄盒，順時針交給 ${this._name(this.state.seats[nextCursor])}。`, "pass");
    } else {
      // Box returns to Godfather
      this.state.boxDiamondsReturned = this.state.boxDiamonds;
      this.state.boxHasFakeDiamondReturned = this.state.boxHasFakeDiamond;
      this.state.boxTokensReturned = [...this.state.boxTokens];
      this.state.phase = PHASES.INVESTIGATION;
      this.state.timer.running = true;
      this.state.timer.updatedAt = Date.now();

      const missing = this.getMissingDiamonds();
      if (missing === 0) {
        this._log("雪茄盒回到教父手中——一顆鑽石都無少！全體手下忠心耿耿！", "phase");
        this._settleGodfatherWin("盒內鑽石完好無缺，無人行竊！教父與全體忠臣不戰而勝！");
      } else {
        this._log(`雪茄盒回到教父手中！教父大怒：有鑽石不翼而飛！盤問正式開始！`, "phase");
      }
    }
    return { ok: true };
  }

  hostForceAdvanceBox(actorId) {
    if (actorId !== this.state.hostId) return { ok: false, error: "只有房主可以強制跳過卡住的玩家。" };
    if (this.state.phase !== PHASES.PASSING_BOX) return { ok: false, error: "目前並非傳盒階段。" };
    const currentId = this.state.seats[this.state.boxCursor];
    // Pick a legal fallback so game never deadlocks
    if (this.state.boxTokens.length > 0) {
      return this.pickFromBox(currentId, { action: "TOKEN", token: this.state.boxTokens[0] });
    }
    if (this.state.boxDiamonds > 0) {
      return this.pickFromBox(currentId, { action: "DIAMONDS", realDiamonds: 1 });
    }
    if (this.state.boxHasFakeDiamond) {
      return this.pickFromBox(currentId, { action: "DIAMONDS", realDiamonds: 0, takeFakeDiamond: true });
    }
    return this.pickFromBox(currentId, { action: "NOTHING" });
  }

  getMissingDiamonds() {
    return Math.max(
      0,
      this.state.totalDiamonds -
      this.state.godfatherPocketed -
      this.state.boxDiamondsReturned -
      this.state.recoveredDiamonds
    );
  }

  _findAliveCleanerId() {
    for (const pid of this.state.seats) {
      const pd = this.state.playerData[pid];
      if (pd && pd.role === ROLES.CLEANER && !pd.eliminated && !pd.revealed && pid !== this.state.activeBossId) {
        return pid;
      }
    }
    return null;
  }

  accusePlayer(actorId, targetId) {
    if (this.state.phase !== PHASES.INVESTIGATION) {
      return { ok: false, error: "目前並非盤問階段。" };
    }
    if (actorId !== this.state.activeBossId && actorId !== this.state.hostId) {
      return { ok: false, error: "只有現任教父可以下令「清空口袋！」。" };
    }
    if (targetId === this.state.activeBossId) {
      return { ok: false, error: "不能指認自己。" };
    }
    const tpd = this.state.playerData[targetId];
    if (!tpd) return { ok: false, error: "找不到該玩家。" };
    if (tpd.eliminated) return { ok: false, error: "該玩家已被淘汰出局。" };
    if (tpd.hasJoker) return { ok: false, error: "該玩家已獲贈美酒證明清白，不能重複指認。" };
    if (tpd.revealed && !(tpd.hasFakeDiamond && tpd.usedFakeDiamond)) {
      return { ok: false, error: "該玩家身份已公開。" };
    }

    const bossLabel = this.state.isTraitorBoss ? "新任教父（叛徒）" : "教父";
    this._log(`${bossLabel}拍檯喝令 ${this._name(targetId)}：「清空口袋！」`, "accuse");

    // Check if an alive, hidden Cleaner can intervene
    const cleanerId = this._findAliveCleanerId();
    if (cleanerId && cleanerId !== targetId) {
      const now = Date.now();
      this.state.phase = PHASES.CLEANER_WINDOW;
      this.state.pendingAccusation = {
        targetId,
        cleanerId,
        startedAt: now,
        expiresAt: now + GAME_CONFIG.CLEANER_WINDOW_MS
      };
      return { ok: true, cleanerWindow: true, expiresAt: now + GAME_CONFIG.CLEANER_WINDOW_MS };
    }

    return this._resolveAccusation(targetId);
  }

  cleanerDecide(actorId, shoot) {
    if (this.state.phase !== PHASES.CLEANER_WINDOW || !this.state.pendingAccusation) {
      return { ok: false, error: "目前並非清道夫反應視窗。" };
    }
    const { targetId, cleanerId } = this.state.pendingAccusation;
    if (actorId !== cleanerId && actorId !== this.state.hostId) {
      return { ok: false, error: "只有清道夫本人（或房主跳過）可操作。" };
    }

    // Clear pending accusation atomically
    this.state.pendingAccusation = null;

    if (!shoot || actorId !== cleanerId) {
      this.state.phase = PHASES.INVESTIGATION;
      return this._resolveAccusation(targetId);
    }

    // Cleaner shouts "POW!"
    const cpd = this.state.playerData[cleanerId];
    const tpd = this.state.playerData[targetId];
    cpd.revealed = true;
    tpd.revealed = true;

    const validSoloTargets = [ROLES.AGENT];
    if (this.state.settings.cleanerKillsExpansionTargets) {
      validSoloTargets.push(ROLES.TRAITOR, ROLES.MINION, ROLES.REVOLUTIONARY, ROLES.DIAMOND_LOVER);
    }

    if (validSoloTargets.includes(tpd.role)) {
      this._log(`💥 清道夫 ${this._name(cleanerId)} 搶先開火，精準狙擊了敵對目標 ${this._name(targetId)}！清道夫獨贏！`, "win");
      this._finalizeSettlement({
        reasonCode: "CLEANER_SOLO_WIN",
        headline: "💥 清道夫精準狙擊・獨贏全場！",
        summary: `清道夫 ${this._name(cleanerId)} 在揭牌前果斷開火，成功擊倒臥底/敵對目標 ${this._name(targetId)}！`,
        baseWinnerIds: [cleanerId]
      });
      return { ok: true, settled: true };
    }

    // Missed target: both Cleaner and Victim are eliminated
    cpd.eliminated = true;
    tpd.eliminated = true;
    this.state.phase = PHASES.INVESTIGATION;

    if (tpd.role === ROLES.THIEF && tpd.realDiamonds > 0) {
      this.state.recoveredDiamonds += tpd.realDiamonds;
      this.state.activeBossRecovered += tpd.realDiamonds;
      this._log(`💥 清道夫 ${this._name(cleanerId)} 開火打中了小偷 ${this._name(targetId)}！雙方同歸於盡，教父收回 ${tpd.realDiamonds} 顆鑽石！`, "accuse");
      if (this.getMissingDiamonds() === 0) {
        this._settleGodfatherWin("清道夫與最後的小偷同歸於盡，所有失竊鑽石全數尋回！");
        return { ok: true, settled: true };
      }
    } else {
      this._log(`💥 清道夫 ${this._name(cleanerId)} 誤傷了 ${this._name(targetId)}！雙方立即出局，教父毋須消耗美酒！`, "accuse");
    }

    return { ok: true, settled: false };
  }

  resolveExpiredCleanerWindow() {
    if (this.state.phase !== PHASES.CLEANER_WINDOW || !this.state.pendingAccusation) {
      return { ok: false };
    }
    const { targetId } = this.state.pendingAccusation;
    this.state.pendingAccusation = null;
    this.state.phase = PHASES.INVESTIGATION;
    return this._resolveAccusation(targetId);
  }

  _resolveAccusation(targetId) {
    const tpd = this.state.playerData[targetId];
    tpd.accusedCount += 1;

    // 1. Fake Diamond Shield (first accusation only)
    if (tpd.hasFakeDiamond && !tpd.usedFakeDiamond) {
      tpd.usedFakeDiamond = true;
      this._log(`💚 ${this._name(targetId)} 掏出了一顆「假鑽石」！並無出局，教父亦不扣美酒，稍後可再次指認。`, "special");
      return { ok: true, fakeDiamondTriggered: true };
    }

    // 2. Crooked Lawyer alignment lock on first real accusation
    if (!this.state.firstRealAccusationDone) {
      this.state.firstRealAccusationDone = true;
      const lawyerId = this.state.seats.find(pid => this.state.playerData[pid]?.role === ROLES.CROOKED_LAWYER);
      if (lawyerId) {
        const lpd = this.state.playerData[lawyerId];
        if (tpd.role === ROLES.THIEF) {
          this.state.crookedLawyerAlliance = "LOYAL";
        } else if (tpd.role === ROLES.LOYAL || tpd.role === ROLES.CLEANER) {
          this.state.crookedLawyerAlliance = "URCHIN";
        } else {
          this.state.crookedLawyerAlliance = "ELIMINATED";
          lpd.eliminated = true;
          lpd.revealed = true;
          this._log(`⚖️ 貪污律師 ${this._name(lawyerId)} 押錯首輪對象，身份敗露立即出局！`, "special");
        }
      }
    }

    tpd.revealed = true;

    // 3. Thief caught
    if (tpd.role === ROLES.THIEF) {
      tpd.eliminated = true;
      this.state.recoveredDiamonds += tpd.realDiamonds;
      this.state.activeBossRecovered += tpd.realDiamonds;
      this._log(`💎 捉到小偷！${this._name(targetId)} 交出 ${tpd.realDiamonds} 顆鑽石並出局禁言！`, "success");
      if (this.getMissingDiamonds() === 0) {
        this._settleGodfatherWin("所有失竊鑽石已全數追回！");
        return { ok: true, settled: true };
      }
      return { ok: true, settled: false };
    }

    // 4. FBI/CIA Agent -> Solo Win (no Joker allowed)
    if (tpd.role === ROLES.AGENT) {
      this._log(`🕵️ 慘中圈套！${this._name(targetId)} 亮出臥底探員證件，一舉將黑幫收網！`, "win");
      this._finalizeSettlement({
        reasonCode: "AGENT_WIN",
        headline: "🕵️ 臥底探員大獲全勝！",
        summary: `教父誤抓了臥底探員 ${this._name(targetId)}，探員無懼收買，獨自贏得勝利！`,
        baseWinnerIds: [targetId]
      });
      return { ok: true, settled: true };
    }

    // 5. Revolutionary -> Viva la Revolución! (no Joker allowed)
    if (tpd.role === ROLES.REVOLUTIONARY) {
      this._log(`✊ ${this._name(targetId)} 高呼「Viva la Revolución！」，古巴革命爆發！`, "win");
      const winners = new Set();
      for (const pid of this.state.seats) {
        const pd = this.state.playerData[pid];
        if (pd.role === ROLES.REVOLUTIONARY) winners.add(pid);
        if (pd.role === ROLES.STREET_URCHIN && !pd.eliminated) winners.add(pid);
        if (pd.role === ROLES.CROOKED_LAWYER && this.state.crookedLawyerAlliance === "URCHIN" && !pd.eliminated) {
          winners.add(pid);
        }
      }
      // Surviving thief(s) with FEWEST real diamonds (Fake Diamond does NOT count)
      const survivingThieves = this.state.seats
        .filter(pid => {
          const pd = this.state.playerData[pid];
          return pd.role === ROLES.THIEF && !pd.eliminated && pd.realDiamonds > 0;
        });
      if (survivingThieves.length > 0) {
        const minD = Math.min(...survivingThieves.map(pid => this.state.playerData[pid].realDiamonds));
        for (const pid of survivingThieves) {
          if (this.state.playerData[pid].realDiamonds === minD) winners.add(pid);
        }
      }
      this._finalizeSettlement({
        reasonCode: "REVOLUTION_WIN",
        headline: "✊ Viva la Revolución！革命陣營勝利！",
        summary: `${this._name(targetId)} 引爆革命，與同伴、街童及偷得最少鑽石的存活小偷共享勝利！`,
        baseWinnerIds: [...winners]
      });
      return { ok: true, settled: true };
    }

    // 6. Diamond Lover -> Shares win with richest (recovered boss vs richest surviving thief)
    if (tpd.role === ROLES.DIAMOND_LOVER) {
      this._log(`💍 鑽石情人 ${this._name(targetId)} 被指認，立即宣佈與全場最富有者共享勝利！`, "win");
      const candidates = [];
      const bossDiamonds = this.state.activeBossRecovered;
      candidates.push({
        id: this.state.activeBossId,
        name: this._name(this.state.activeBossId),
        diamonds: bossDiamonds,
        isBoss: true
      });
      for (const pid of this.state.seats) {
        const pd = this.state.playerData[pid];
        if (pd.role === ROLES.THIEF && !pd.eliminated && pd.realDiamonds > 0) {
          candidates.push({
            id: pid,
            name: this._name(pid),
            diamonds: pd.realDiamonds,
            isBoss: false
          });
        }
      }
      const maxD = Math.max(...candidates.map(c => c.diamonds));
      const top = candidates.filter(c => c.diamonds === maxD);
      if (top.length === 1) {
        this._finalizeSettlement({
          reasonCode: "DIAMOND_LOVER_WIN",
          headline: "💍 鑽石情人與首富共享勝利！",
          summary: `${this._name(targetId)} 與坐擁 ${maxD} 顆鑽石的 ${top[0].name} 攜手勝出（不與忠臣、黨羽或街童共享）！`,
          baseWinnerIds: [targetId, top[0].id]
        });
        return { ok: true, settled: true };
      }
      // Tie: Diamond Lover chooses co-winner
      this.state.phase = PHASES.DIAMOND_LOVER_TIE;
      this.state.diamondLoverTie = { loverId: targetId, candidates: top };
      return { ok: true, tiePicker: true };
    }

    // 7. Wrong accusation on other non-Thief (LOYAL, DRIVER, STREET_URCHIN, CLEANER, TRAITOR, MINION, CROOKED_LAWYER)
    if (this.state.isTraitorBoss) {
      // Traitor as Godfather makes a mistake!
      const isLoyalAvenger =
        tpd.role === ROLES.LOYAL ||
        (tpd.role === ROLES.CROOKED_LAWYER && this.state.crookedLawyerAlliance === "LOYAL");

      if (isLoyalAvenger) {
        const richest = this._getRichestSurvivingThieves();
        const winners = [targetId, ...richest];
        this._log(`⚔️ 叛徒教父誤殺忠臣 ${this._name(targetId)}！忠臣為舊主復仇，與最富有的小偷共同獲勝！`, "win");
        this._finalizeSettlement({
          reasonCode: "LOYAL_VENGEANCE_WIN",
          headline: "⚔️ 忠臣復仇成功・與首富小偷同勝！",
          summary: `叛徒教父冤枉了忠臣 ${this._name(targetId)}，忠臣聯手最富有的小偷贏得勝利！`,
          baseWinnerIds: winners
        });
        return { ok: true, settled: true };
      }

      // Any other mistake by Traitor -> normal Thieves + Street Urchins win
      this._settleThievesWin("叛徒教父查案失手，未能追回剩餘鑽石！");
      return { ok: true, settled: true };
    }

    // Original Godfather mistake
    if (this.state.jokersRemaining > 0) {
      this.state.jokersRemaining -= 1;
      tpd.hasJoker = true;
      this._log(`🥃 教父冤枉了 ${this._name(targetId)}！奉上一瓶美酒賠罪（剩餘美酒：${this.state.jokersRemaining}），查案繼續。`, "warn");
      return { ok: true, jokerUsed: true };
    }

    // Godfather has 0 Jokers left -> Eliminated! Check for Traitor Takeover
    this.state.playerData[this.state.godfatherId].eliminated = true;
    const traitorId = this.state.seats.find(pid => {
      const pd = this.state.playerData[pid];
      return pd.role === ROLES.TRAITOR && !pd.eliminated && pid !== targetId;
    });

    if (traitorId) {
      this.state.activeBossId = traitorId;
      this.state.isTraitorBoss = true;
      this.state.activeBossRecovered = 0; // Reminder: Traitor does NOT gain diamonds recovered by former Godfather
      this.state.playerData[traitorId].revealed = true;
      this._log(`👑 原教父失勢出局！叛徒 ${this._name(traitorId)} 趁勢奪權成為新教父，接管雪茄盒與暗藏鑽石繼續查案！`, "special");
      return { ok: true, traitorTakeover: true, newBossId: traitorId };
    }

    // No Traitor -> Thieves + Street Urchins win!
    this._settleThievesWin(`教父冤枉了 ${this._name(targetId)} 且已無美酒可用，教父倒台！`);
    return { ok: true, settled: true };
  }

  chooseDiamondLoverCoWinner(actorId, coWinnerId) {
    if (this.state.phase !== PHASES.DIAMOND_LOVER_TIE || !this.state.diamondLoverTie) {
      return { ok: false, error: "目前並非鑽石情人擇偶階段。" };
    }
    const { loverId, candidates } = this.state.diamondLoverTie;
    if (actorId !== loverId && actorId !== this.state.hostId) {
      return { ok: false, error: "只有鑽石情人可以選擇同勝對象。" };
    }
    const chosen = candidates.find(c => c.id === coWinnerId);
    if (!chosen) return { ok: false, error: "所選對象不在同分名單內。" };
    this.state.diamondLoverTie = null;
    this._finalizeSettlement({
      reasonCode: "DIAMOND_LOVER_WIN",
      headline: "💍 鑽石情人傾心擇偶・共享勝利！",
      summary: `${this._name(loverId)} 在同分之中選擇了 ${chosen.name}（${chosen.diamonds} 顆鑽石）攜手勝出！`,
      baseWinnerIds: [loverId, chosen.id]
    });
    return { ok: true };
  }

  _getRichestSurvivingThieves() {
    const surviving = this.state.seats.filter(pid => {
      const pd = this.state.playerData[pid];
      return pd.role === ROLES.THIEF && !pd.eliminated && pd.realDiamonds > 0;
    });
    if (surviving.length === 0) return [];
    const maxD = Math.max(...surviving.map(pid => this.state.playerData[pid].realDiamonds));
    return surviving.filter(pid => this.state.playerData[pid].realDiamonds === maxD);
  }

  _settleGodfatherWin(summary) {
    const winners = new Set([this.state.activeBossId]);
    if (this.state.isTraitorBoss) {
      // Official rule: Minion wins with Traitor, unlike Loyal Henchmen of former Godfather
      for (const pid of this.state.seats) {
        if (this.state.playerData[pid].role === ROLES.MINION) winners.add(pid);
      }
      this._finalizeSettlement({
        reasonCode: "TRAITOR_BOSS_WIN",
        headline: "👑 叛徒教父篡位成功・追回全數鑽石！",
        summary,
        baseWinnerIds: [...winners]
      });
    } else {
      for (const pid of this.state.seats) {
        const pd = this.state.playerData[pid];
        if (pd.role === ROLES.LOYAL) winners.add(pid);
        if (pd.role === ROLES.CLEANER && !pd.eliminated) winners.add(pid);
        if (pd.role === ROLES.CROOKED_LAWYER && this.state.crookedLawyerAlliance === "LOYAL" && !pd.eliminated) {
          winners.add(pid);
        }
      }
      this._finalizeSettlement({
        reasonCode: "GODFATHER_WIN",
        headline: "👑 教父威嚴無損・忠臣陣營大勝！",
        summary,
        baseWinnerIds: [...winners]
      });
    }
  }

  _settleThievesWin(summary) {
    const winners = new Set(this._getRichestSurvivingThieves());
    for (const pid of this.state.seats) {
      const pd = this.state.playerData[pid];
      if (pd.role === ROLES.STREET_URCHIN && !pd.eliminated) winners.add(pid);
      if (pd.role === ROLES.CROOKED_LAWYER && this.state.crookedLawyerAlliance === "URCHIN" && !pd.eliminated) {
        winners.add(pid);
      }
    }
    this._finalizeSettlement({
      reasonCode: "THIEVES_WIN",
      headline: "💎 盜賊得手・街童歡呼！",
      summary,
      baseWinnerIds: [...winners]
    });
  }

  _finalizeSettlement({ reasonCode, headline, summary, baseWinnerIds }) {
    const winnerSet = new Set(baseWinnerIds);
    // Apply Driver rule iteratively (right neighbor in clockwise circle = previous index)
    const n = this.state.seats.length;
    let changed = true;
    while (changed) {
      changed = false;
      for (let i = 0; i < n; i++) {
        const pid = this.state.seats[i];
        const pd = this.state.playerData[pid];
        if (pd && pd.role === ROLES.DRIVER && !pd.eliminated && !winnerSet.has(pid)) {
          const rightNeighborId = this.state.seats[(i - 1 + n) % n];
          if (winnerSet.has(rightNeighborId)) {
            winnerSet.add(pid);
            changed = true;
          }
        }
      }
    }

    this.state.phase = PHASES.SETTLEMENT;
    this.state.timer.running = false;
    this.state.settlement = {
      reasonCode,
      headline,
      summary,
      winnerIds: [...winnerSet]
    };
  }

  hostForceSettlement(actorId, customNote = "由主持人提前結束並揭曉全場身份。") {
    if (actorId !== this.state.hostId) return { ok: false, error: "只有房主可以強制結算。" };
    if (this.state.phase === PHASES.LOBBY) return { ok: false, error: "遊戲尚未開始。" };
    this._finalizeSettlement({
      reasonCode: "HOST_OVERRIDE",
      headline: "🛠️ 主持提前揭曉全場真相",
      summary: customNote,
      baseWinnerIds: []
    });
    return { ok: true };
  }

  hostAdjustJokers(actorId, delta) {
    if (actorId !== this.state.hostId) return { ok: false, error: "只有房主可以調整美酒數。" };
    this.state.jokersRemaining = Math.max(0, Math.min(5, this.state.jokersRemaining + Number(delta || 0)));
    this._log(`🛠️ 主持調整剩餘美酒為 ${this.state.jokersRemaining} 瓶。`, "info");
    return { ok: true };
  }

  hostToggleTimer(actorId, action) {
    if (actorId !== this.state.hostId && actorId !== this.state.activeBossId) {
      return { ok: false, error: "只有房主或教父可以控制計時器。" };
    }
    const now = Date.now();
    if (action === "RESET") {
      this.state.timer = {
        running: false,
        remainingSec: Number(this.state.settings.discussionSec) || GAME_CONFIG.DEFAULT_DISCUSSION_SEC,
        updatedAt: now
      };
    } else if (action === "TOGGLE") {
      if (this.state.timer.running) {
        const elapsed = Math.floor((now - this.state.timer.updatedAt) / 1000);
        this.state.timer.remainingSec = Math.max(0, this.state.timer.remainingSec - elapsed);
        this.state.timer.running = false;
        this.state.timer.updatedAt = now;
      } else {
        this.state.timer.running = true;
        this.state.timer.updatedAt = now;
      }
    }
    return { ok: true };
  }

  returnToLobby(actorId, nextGodfatherId = null) {
    if (actorId !== this.state.hostId) return { ok: false, error: "只有房主可以開啟新局。" };
    this.state.phase = PHASES.LOBBY;
    this.state.godfatherId = nextGodfatherId || null;
    this.state.pendingAccusation = null;
    this.state.diamondLoverTie = null;
    this.state.settlement = null;
    this._log("全體返回哈瓦那等候室，準備下一局！", "phase");
    return { ok: true };
  }

  _name(id) {
    return this.state.players.find(p => p.id === id)?.name || "未知玩家";
  }

  /**
   * Privacy-safe projection for a specific client (or spectator if viewerId is spectator/null)
   */
  getProjectionFor(viewerId) {
    const s = this.state;
    const isSettled = s.phase === PHASES.SETTLEMENT;
    const isActiveBoxHolder = s.phase === PHASES.PASSING_BOX && s.seats[s.boxCursor] === viewerId;
    const isActiveBoss = s.activeBossId === viewerId;
    const myPd = s.playerData[viewerId] || null;

    const publicSeats = s.seats.map((pid, idx) => {
      const p = s.players.find(x => x.id === pid);
      const pd = s.playerData[pid];
      const revealFull = isSettled || (pd && pd.revealed && pd.role !== ROLES.THIEF) || (pd && pd.eliminated);
      return {
        id: pid,
        name: p ? p.name : "已離開",
        connected: p ? p.connected : false,
        seatIndex: idx,
        isGodfather: pid === s.godfatherId,
        isActiveBoss: pid === s.activeBossId,
        hasBox: s.phase === PHASES.PASSING_BOX && s.boxCursor === idx,
        eliminated: pd ? pd.eliminated : false,
        hasJoker: pd ? pd.hasJoker : false,
        usedFakeDiamond: pd ? pd.usedFakeDiamond : false,
        revealed: pd ? pd.revealed : false,
        publicRole: revealFull && pd ? pd.role : null,
        publicRealDiamonds: (isSettled || (pd && pd.eliminated && pd.role === ROLES.THIEF)) && pd ? pd.realDiamonds : null,
        publicHasFakeDiamond: isSettled && pd ? pd.hasFakeDiamond : false,
        publicBoxMemoryBefore: isSettled && pd ? pd.boxMemoryBefore : null,
        publicBoxMemoryAfter: isSettled && pd ? pd.boxMemoryAfter : null
      };
    });

    const projection = {
      roomCode: s.roomCode,
      phase: s.phase,
      roundNumber: s.roundNumber,
      hostId: s.hostId,
      settings: s.settings,
      players: s.players,
      seats: publicSeats,
      godfatherId: s.godfatherId,
      activeBossId: s.activeBossId,
      isTraitorBoss: s.isTraitorBoss,
      totalDiamonds: s.totalDiamonds,
      initialBoxTokens: s.initialBoxTokens,
      jokersInitial: s.jokersInitial,
      jokersRemaining: s.jokersRemaining,
      recoveredDiamonds: s.recoveredDiamonds,
      activeBossRecovered: s.activeBossRecovered,
      boxCursor: s.boxCursor,
      crookedLawyerAlliance: isSettled ? s.crookedLawyerAlliance : null,
      feltBagDiscarded: isSettled ? s.feltBagDiscarded : null,
      pendingAccusation: s.pendingAccusation ? {
        targetId: s.pendingAccusation.targetId,
        targetName: this._name(s.pendingAccusation.targetId),
        expiresAt: s.pendingAccusation.expiresAt,
        canShoot: s.pendingAccusation.cleanerId === viewerId
      } : null,
      diamondLoverTie: s.diamondLoverTie ? {
        loverId: s.diamondLoverTie.loverId,
        loverName: this._name(s.diamondLoverTie.loverId),
        canChoose: s.diamondLoverTie.loverId === viewerId || s.hostId === viewerId,
        candidates: s.diamondLoverTie.candidates
      } : null,
      timer: s.timer,
      logs: s.logs.slice(-25),
      settlement: s.settlement,
      // Private view strictly scoped to viewerId
      privateView: {
        myData: myPd ? {
          role: myPd.role,
          realDiamonds: myPd.realDiamonds,
          hasFakeDiamond: myPd.hasFakeDiamond,
          usedFakeDiamond: myPd.usedFakeDiamond,
          eliminated: myPd.eliminated,
          hasJoker: myPd.hasJoker,
          feltBagDiscarded: myPd.feltBagDiscarded,
          boxMemoryBefore: myPd.boxMemoryBefore,
          boxMemoryAfter: myPd.boxMemoryAfter,
          lawyerAlliance: myPd.role === ROLES.CROOKED_LAWYER ? s.crookedLawyerAlliance : null
        } : null,
        cigarBox: isActiveBoxHolder ? {
          diamonds: s.boxDiamonds,
          hasFakeDiamond: s.boxHasFakeDiamond,
          tokens: [...s.boxTokens],
          isFirstPlayer: s.boxCursor === 1,
          isLastPlayer: s.boxCursor === s.seats.length - 1,
          feltBagEnabled: s.settings.feltBagEnabled
        } : null,
        bossIntel: (isActiveBoss || isSettled) ? {
          godfatherPocketed: s.godfatherPocketed,
          boxDiamondsReturned: s.boxDiamondsReturned,
          boxHasFakeDiamondReturned: s.boxHasFakeDiamondReturned,
          boxTokensReturned: s.boxTokensReturned,
          missingDiamonds: s.phase === PHASES.INVESTIGATION || s.phase === PHASES.CLEANER_WINDOW || s.phase === PHASES.DIAMOND_LOVER_TIE || isSettled
            ? this.getMissingDiamonds()
            : null
        } : null
      }
    };

    return projection;
  }
}

/**
 * Cloudflare Durable Object: MafiaCubaRoom
 */
export class MafiaCubaRoom {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.engine = null;
    this.sessions = new Map(); // WebSocket -> { playerId }
    this.loaded = false;
  }

  async _ensureLoaded(roomCode) {
    if (this.loaded) return;
    try {
      const saved = await this.state.storage.get("roomState");
      this.engine = new MafiaCubaEngine(roomCode || "CUBA");
      if (saved && saved.roomCode) {
        this.engine.state = saved;
        // Mark everyone disconnected on cold boot until they reconnect
        for (const p of this.engine.state.players) p.connected = false;
      }
    } catch (err) {
      this.engine = new MafiaCubaEngine(roomCode || "CUBA");
      this.engine._log(`⚠️ 儲存狀態讀取異常，已重設房間狀態：${err.message}`, "warn");
    }
    this.loaded = true;
  }

  async _persist() {
    try {
      await this.state.storage.put("roomState", this.engine.state);
    } catch (err) {
      this._broadcastError(`儲存房間狀態失敗：${err.message}`);
    }
  }

  async alarm() {
    await this._ensureLoaded();
    if (this.engine.state.phase === PHASES.CLEANER_WINDOW && this.engine.state.pendingAccusation) {
      if (Date.now() >= this.engine.state.pendingAccusation.expiresAt - 100) {
        this.engine.resolveExpiredCleanerWindow();
        await this._persist();
        this._broadcastState();
      }
    }
  }

  async fetch(request) {
    const url = new URL(request.url);
    const roomCode = (url.searchParams.get("room") || "CUBA").toUpperCase();
    await this._ensureLoaded(roomCode);

    if (request.headers.get("Upgrade") !== "websocket") {
      return new Response(JSON.stringify({
        ok: true,
        roomCode: this.engine.state.roomCode,
        phase: this.engine.state.phase,
        playerCount: this.engine.state.players.filter(p => !p.isSpectator).length
      }), { headers: { "content-type": "application/json; charset=utf-8" } });
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    server.accept();

    const meta = { playerId: null };
    this.sessions.set(server, meta);

    server.addEventListener("message", async (event) => {
      try {
        const msg = JSON.parse(event.data);
        await this._handleMessage(server, meta, msg);
      } catch (err) {
        this._send(server, { type: "ERROR", error: `指令解析失敗：${err.message}` });
      }
    });

    server.addEventListener("close", async () => {
      this.sessions.delete(server);
      if (meta.playerId) {
        // Only mark disconnected if no other socket holds this playerId
        const stillOnline = [...this.sessions.values()].some(m => m.playerId === meta.playerId);
        if (!stillOnline) {
          this.engine.setDisconnected(meta.playerId);
          await this._persist();
          this._broadcastState();
        }
      }
    });

    return new Response(null, { status: 101, webSocket: client });
  }

  async _handleMessage(ws, meta, msg) {
    if (!msg || typeof msg.type !== "string") return;

    if (msg.type === "PING") {
      if (this.engine.state.phase === PHASES.CLEANER_WINDOW &&
          this.engine.state.pendingAccusation &&
          Date.now() >= this.engine.state.pendingAccusation.expiresAt) {
        this.engine.resolveExpiredCleanerWindow();
        await this._persist();
        this._broadcastState();
      }
      this._send(ws, { type: "PONG", ts: Date.now() });
      return;
    }

    let res = { ok: false, error: "未知指令。" };

    switch (msg.type) {
      case "JOIN": {
        const pid = String(msg.playerId || "").trim() || crypto.randomUUID();
        res = this.engine.addOrReconnectPlayer({
          id: pid,
          name: msg.name,
          isSpectator: !!msg.isSpectator
        });
        if (res.ok) {
          meta.playerId = pid;
          this._send(ws, { type: "JOINED", playerId: pid, reconnected: res.reconnected });
        }
        break;
      }
      case "UPDATE_SETTINGS":
        res = this.engine.updateSettings(meta.playerId, msg.patch || {});
        break;
      case "MOVE_SEAT":
        res = this.engine.moveSeat(meta.playerId, msg.targetId, Number(msg.delta) || 0);
        break;
      case "REMOVE_PLAYER":
        res = this.engine.removePlayer(meta.playerId, msg.targetId);
        break;
      case "START_GAME":
        res = this.engine.startGame(meta.playerId, msg.godfatherId || null);
        break;
      case "GODFATHER_LOCK_BOX":
        res = this.engine.godfatherLockBox(meta.playerId, msg.pocketCount);
        break;
      case "PICK_FROM_BOX":
        res = this.engine.pickFromBox(meta.playerId, msg);
        break;
      case "HOST_FORCE_ADVANCE_BOX":
        res = this.engine.hostForceAdvanceBox(meta.playerId);
        break;
      case "ACCUSE":
        res = this.engine.accusePlayer(meta.playerId, msg.targetId);
        if (res.ok && res.cleanerWindow && res.expiresAt) {
          try {
            await this.state.storage.setAlarm(res.expiresAt);
          } catch (err) {
            this.engine._log(`⚠️ 倒數排程不可用，立即揭曉指認結果：${err.message}`, "warn");
            this.engine.resolveExpiredCleanerWindow();
          }
        }
        break;
      case "CLEANER_DECIDE":
        res = this.engine.cleanerDecide(meta.playerId, !!msg.shoot);
        break;
      case "DIAMOND_LOVER_CHOOSE":
        res = this.engine.chooseDiamondLoverCoWinner(meta.playerId, msg.coWinnerId);
        break;
      case "HOST_FORCE_SETTLEMENT":
        res = this.engine.hostForceSettlement(meta.playerId, msg.note);
        break;
      case "HOST_ADJUST_JOKERS":
        res = this.engine.hostAdjustJokers(meta.playerId, msg.delta);
        break;
      case "HOST_TOGGLE_TIMER":
        res = this.engine.hostToggleTimer(meta.playerId, msg.action);
        break;
      case "RETURN_TO_LOBBY":
        res = this.engine.returnToLobby(meta.playerId, msg.nextGodfatherId || null);
        break;
      default:
        res = { ok: false, error: `不支援的指令類型：${msg.type}` };
    }

    if (!res.ok) {
      this._send(ws, { type: "ERROR", error: res.error });
      return;
    }

    await this._persist();
    this._broadcastState();
  }

  _send(ws, payload) {
    try {
      ws.send(JSON.stringify(payload));
    } catch (_) {
      // Closed socket cleaned up on close event
    }
  }

  _broadcastError(error) {
    for (const ws of this.sessions.keys()) {
      this._send(ws, { type: "ERROR", error });
    }
  }

  _broadcastState() {
    for (const [ws, meta] of this.sessions.entries()) {
      const projection = this.engine.getProjectionFor(meta.playerId);
      this._send(ws, { type: "STATE", state: projection });
    }
  }
}

function generateRoomCode() {
  const chars = GAME_CONFIG.ROOM_CODE_CHARS;
  let code = "";
  for (let i = 0; i < 4; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return code;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // Create a fresh room code
    if (url.pathname === "/api/create-room" && request.method === "POST") {
      const roomCode = generateRoomCode();
      return new Response(JSON.stringify({ ok: true, roomCode }), {
        headers: { "content-type": "application/json; charset=utf-8" }
      });
    }

    // Room WebSocket & status endpoint
    if (url.pathname === "/ws" || url.pathname === "/api/room-status") {
      const roomCode = (url.searchParams.get("room") || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
      if (!roomCode) {
        return new Response(JSON.stringify({ ok: false, error: "請提供有效房間號碼。" }), {
          status: 400,
          headers: { "content-type": "application/json; charset=utf-8" }
        });
      }
      const id = env.ROOMS.idFromName(roomCode);
      const stub = env.ROOMS.get(id);
      return stub.fetch(request);
    }

    // Serve static front-end assets from ./public via Worker Static Assets binding
    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }

    return new Response("Mafia de Cuba Worker is running.", { status: 200 });
  }
};
