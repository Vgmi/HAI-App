import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildDefaultGameTitle,
  getGameEngine,
  isGameIdleExpired,
  isMoveUnderByteLimit,
  listGameEngines,
  rpsEngine,
  tictactoeEngine,
} from './index';

test('game engine registry registers tictactoe and rps with aiPlayer disabled', () => {
  const engines = listGameEngines();
  assert.ok(engines.some((e) => e.id === 'tictactoe'));
  assert.ok(engines.some((e) => e.id === 'rps'));
  assert.equal(getGameEngine('tictactoe')?.aiPlayer?.enabled, false);
  assert.equal(getGameEngine('rps')?.aiPlayer?.enabled, false);
  assert.equal(getGameEngine('unknown_game'), null);
});

test('move byte limit enforces strictly under 200 bytes and idle expiry checks 24 hours', () => {
  assert.equal(isMoveUnderByteLimit({ cell: 4 }), true);
  assert.equal(isMoveUnderByteLimit({ choice: 'rock' }), true);
  assert.equal(isMoveUnderByteLimit({ padding: 'x'.repeat(200) }), false);
  assert.equal(isMoveUnderByteLimit(undefined), false);

  const now = Date.UTC(2026, 5, 15, 12, 0, 0);
  assert.equal(isGameIdleExpired(now - 23 * 3600 * 1000, now), false);
  assert.equal(isGameIdleExpired(now - 24 * 3600 * 1000, now), true);
  assert.equal(isGameIdleExpired(null, now), false);

  assert.equal(
    buildDefaultGameTitle('Tic-tac-toe', 'Daniel Okafor'),
    'Tic-tac-toe · you vs Daniel'
  );
});

test('tictactoe engine enforces turns, free cells, X starter / O opponent, win and draw', () => {
  let state = tictactoeEngine.init(['u_maya', 'u_daniel']);
  assert.equal(tictactoeEngine.getTurnUid(state), 'u_maya');
  assert.deepEqual(tictactoeEngine.publicView(state).marks, {
    u_maya: 'X',
    u_daniel: 'O',
  });

  // Out-of-turn rejected
  const wrongTurn = tictactoeEngine.validateMove(state, 'u_daniel', { cell: 0 });
  assert.equal(wrongTurn.ok, false);
  if (!wrongTurn.ok) assert.equal(wrongTurn.code, 'not_your_turn');

  // Spectator rejected
  const spectator = tictactoeEngine.validateMove(state, 'u_watcher', { cell: 0 });
  assert.equal(spectator.ok, false);
  if (!spectator.ok) assert.equal(spectator.code, 'not_player');

  // Out-of-range cell rejected
  const badCell = tictactoeEngine.validateMove(state, 'u_maya', { cell: 9 });
  assert.equal(badCell.ok, false);

  // Valid move by starter (X)
  const m1 = tictactoeEngine.validateMove(state, 'u_maya', { cell: 0 });
  assert.equal(m1.ok, true);
  if (m1.ok) state = tictactoeEngine.applyMove(state, 'u_maya', m1.move);
  assert.equal(tictactoeEngine.getTurnUid(state), 'u_daniel');

  // Occupied cell rejected
  const occupied = tictactoeEngine.validateMove(state, 'u_daniel', { cell: 0 });
  assert.equal(occupied.ok, false);
  if (!occupied.ok) assert.equal(occupied.code, 'square_occupied');

  // Play to X win (0, 1, 2)
  state = tictactoeEngine.applyMove(state, 'u_daniel', { cell: 3 });
  state = tictactoeEngine.applyMove(state, 'u_maya', { cell: 1 });
  state = tictactoeEngine.applyMove(state, 'u_daniel', { cell: 4 });
  state = tictactoeEngine.applyMove(state, 'u_maya', { cell: 2 });

  assert.deepEqual(tictactoeEngine.result(state), { winnerUid: 'u_maya' });
  assert.equal(tictactoeEngine.getTurnUid(state), null);
  assert.deepEqual(tictactoeEngine.publicView(state).winningLine, [0, 1, 2]);

  // Further moves rejected after game ends
  const afterEnd = tictactoeEngine.validateMove(state, 'u_daniel', { cell: 5 });
  assert.equal(afterEnd.ok, false);
  if (!afterEnd.ok) assert.equal(afterEnd.code, 'game_not_active');

  // Draw scenario
  let drawState = tictactoeEngine.init(['u_a', 'u_b']);
  const drawMoves: Array<[string, number]> = [
    ['u_a', 0],
    ['u_b', 1],
    ['u_a', 2],
    ['u_b', 4],
    ['u_a', 3],
    ['u_b', 5],
    ['u_a', 7],
    ['u_b', 6],
    ['u_a', 8],
  ];
  for (const [uid, cell] of drawMoves) {
    drawState = tictactoeEngine.applyMove(drawState, uid, { cell });
  }
  assert.deepEqual(tictactoeEngine.result(drawState), { draw: true });
});

test('rps engine hides first mover choice in secrets and resolves best-of-3 match', () => {
  let state = rpsEngine.init(['u_maya', 'u_daniel']);
  assert.equal(rpsEngine.getTurnUid(state), 'u_maya');

  // Invalid choice rejected
  const bad = rpsEngine.validateMove(state, 'u_maya', { choice: 'lizard' });
  assert.equal(bad.ok, false);

  // Round 1: Maya picks rock -> stored ONLY in secrets, NOT in publicView
  const r1m1 = rpsEngine.validateMove(state, 'u_maya', { choice: 'rock' });
  assert.equal(r1m1.ok, true);
  if (r1m1.ok) state = rpsEngine.applyMove(state, 'u_maya', r1m1.move);

  const pubAfterFirst = rpsEngine.publicView(state);
  assert.equal(JSON.stringify(pubAfterFirst).includes('rock'), false);
  assert.deepEqual(pubAfterFirst.lockedUids, ['u_maya']);
  assert.equal(rpsEngine.getTurnUid(state), 'u_daniel');

  const secretsAfterFirst = rpsEngine.extractSecrets!(state);
  assert.deepEqual(secretsAfterFirst.u_maya, { choice: 'rock', round: 1 });
  assert.equal(secretsAfterFirst.u_daniel, null);

  // Hydrate from publicView + secrets just like Firestore transaction does
  const hydrated = rpsEngine.hydrateState!(
    pubAfterFirst,
    ['u_maya', 'u_daniel'],
    rpsEngine.getTurnUid(state),
    { u_maya: secretsAfterFirst.u_maya! }
  );

  // Round 1: Daniel picks scissors -> Maya wins round 1, secrets cleared
  state = rpsEngine.applyMove(hydrated, 'u_daniel', { choice: 'scissors' });
  assert.equal(rpsEngine.result(state), null);
  assert.deepEqual(rpsEngine.publicView(state).scores, { u_maya: 1, u_daniel: 0 });
  assert.deepEqual(rpsEngine.publicView(state).lockedUids, []);
  assert.equal(rpsEngine.publicView(state).rounds.length, 1);
  assert.equal(rpsEngine.extractSecrets!(state).u_maya, null);
  assert.equal(rpsEngine.extractSecrets!(state).u_daniel, null);

  // Round 2: tie round (Daniel goes first on even round)
  assert.equal(rpsEngine.getTurnUid(state), 'u_daniel');
  state = rpsEngine.applyMove(state, 'u_daniel', { choice: 'paper' });
  state = rpsEngine.applyMove(state, 'u_maya', { choice: 'paper' });
  assert.equal(rpsEngine.result(state), null);
  assert.deepEqual(rpsEngine.publicView(state).scores, { u_maya: 1, u_daniel: 0 });

  // Round 3: Maya wins 2nd point -> match done!
  assert.equal(rpsEngine.getTurnUid(state), 'u_maya');
  state = rpsEngine.applyMove(state, 'u_maya', { choice: 'paper' });
  state = rpsEngine.applyMove(state, 'u_daniel', { choice: 'rock' });
  assert.deepEqual(rpsEngine.result(state), { winnerUid: 'u_maya' });
  assert.equal(rpsEngine.getTurnUid(state), null);
});
