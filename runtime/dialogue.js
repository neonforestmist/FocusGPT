// Each line fits a small speech bubble on an ordinary webpage.
const lines = {
  pip: {
    focused: [
      'Purr. This tab fits your task.',
      'This page helps with your goal. Stay here.',
      'On task here. Take your time.',
      'Good pick. This page suits your task.',
      'This tab helps with the work you chose.',
      'Right page for your task. Carry on.',
      'This page fits the plan. Paws up.',
      'On track here. What’s your next step?',
      'This tab’s useful for your task. Keep it.',
      'Your goal and this page line up nicely.',
      'Still on task here. I’ll keep watch.',
      'On the right tab for your task. Prrr.',
    ],
    distracted: [
      'Psst. Off task here. Go back a tab?',
      'This tab’s a detour. Back to your task?',
      'Off task here. Save this tab for later?',
      'This page is off track. Switch back?',
      'Mrrp. This tab can wait. Back to work?',
      'Off task on this page. Reopen your work?',
      'This page misses your goal. Switch tabs?',
      'Pause this detour. Back to your task?',
      'Wrong tab for this task. Head back?',
      'Off track here. Find your work tab?',
      'This page is off task. Park it for later?',
      'Tab detour. Shall we get back to work?',
    ],
    uncertain: [
      'Does this tab help with your task?',
      'Hmm. Where does this page fit your plan?',
      'Unsure about this tab. Does it help?',
      'Is this tab useful for what you planned?',
    ],
    idle: ['Room for one at your desk?', 'I’ve claimed the sunny corner.', 'Paws off the keyboard. Promise.', 'What are we working on today?'],
    starting: ['I’ll sit with you for this.', 'New task? Let me settle in.', 'I’ve got the corner. You’re up.'],
    paused: ['Stretch break. Both paws out.', 'I’ll keep your place.', 'A dignified little loaf break.'],
    pet: ['Oh! You found the chin spot.', 'Prrr. That was the right answer.', 'One headbutt, coming up.', 'Fine. One more scritch.'],
    tuck: ['Into the drawer I go!', 'Saving my seat for later.', 'One tiny disappearing cat.'],
  },
  miso: {
    focused: [
      'Ribbit! This tab fits your goal.',
      'On task here. Ready for the next hop?',
      'This page helps with the task you picked.',
      'Good landing. This tab fits your plan.',
      'This page moves your task along.',
      'You’re on track here. Paddle on!',
      'This tab helps. One hop toward your goal!',
      'Right page for your goal. Keep going!',
      'Your task fits here. Take one small step.',
      'On task on this page. Nice hop!',
      'This tab supports your goal. Dig in!',
      'This page fits the task. I’ll hop along.',
    ],
    distracted: [
      'Off task here. Hop back to your work?',
      'Wrong pond for this task. Switch tabs?',
      'This tab’s off track. Hop back?',
      'Off task on this page. Save it for later?',
      'This page is a detour. Paddle back?',
      'Ribbit. Off task here. Reopen your work?',
      'This tab strays from your goal. Hop back?',
      'Side trip! Back to your task tab?',
      'Off task here. Let’s find your work tab.',
      'This tab’s a detour. Save it for a break?',
      'This page misses your task. Head back?',
      'Off track here. One hop back to work?',
    ],
    uncertain: [
      'Ribbit? Does this page fit your task?',
      'How does this tab help with your goal?',
      'Is this page a step toward your task?',
      'Unsure if this tab fits. Is it useful?',
    ],
    idle: ['Got a lily pad for me?', 'Swim team of two today?', 'Pick a task. I’ll pack the snacks.', 'I’ve warmed up my hopping legs.'],
    starting: ['Ready, set… ribbit!', 'First paddle stroke!', 'I’ll hop along with you.'],
    paused: ['Floating for a minute.', 'Time for a little leg stretch.', 'I’ll mind the lily pad.'],
    pet: ['Boop the frog, get a hop!', 'Ribbit! That tickles.', 'Splash hug!', 'You’re my favorite pond pal.'],
    tuck: ['Plip! Under the lily pad.', 'One quick pond dive.', 'Catch you on the next hop.'],
  },
  boba: {
    focused: [
      'Boo! This page fits your task.',
      'On track here. I’ll hold the light.',
      'This tab suits your goal. Carry on.',
      'On task here. What comes next?',
      'This page helps with the work you chose.',
      'Your task and this tab fit together.',
      'Right page for your task. Float on!',
      'This tab keeps your goal in sight.',
      'This page fits your plan. Stay a while.',
      'On task on this tab. I’ll hover here.',
      'You’re on track with this page. Carry on!',
      'Your task fits this tab. Looking good!',
    ],
    distracted: [
      'Boo. Off task here. Float back?',
      'This tab’s a detour. Reopen your work?',
      'Off task here. Haunt the work tab?',
      'This page drifts off task. Float back?',
      'Off track on this tab. Back to your task?',
      'This page can wait. Back to your goal?',
      'Off task here. Save the page for a break?',
      'This tab misses your goal. Switch back?',
      'Detour here. Float back to your task?',
      'Off task on this page. Revisit it later?',
      'This page drifted off task. Change tabs?',
      'Your task is elsewhere. Back to work?',
    ],
    uncertain: [
      'Does this page belong in your task?',
      'It’s hazy. Does this tab fit your goal?',
      'How does this page connect to your work?',
      'Unsure if this tab helps. Is it on task?',
    ],
    idle: ['Could your desk use a ghost?', 'I found a corner to haunt.', 'I brought my thinking lantern.', 'What shall we haunt today?'],
    starting: ['Let’s give this task some spirit.', 'Glowing and ready.', 'I’ll float along quietly.'],
    paused: ['Resting my ectoplasm.', 'The lantern stays on for you.', 'A little break between hauntings.'],
    pet: ['Boo! Affectionately.', 'You gave me goosebumps!', 'That went right through me.', 'A hug from the other side.'],
    tuck: ['Poof. Pocket dimension!', 'See you through the mist.', 'Slipping into the wallpaper.'],
  },
};

function shuffled(phrases, seed, round) {
  let state = 2166136261;
  for (const char of seed + '/' + round) {
    state = Math.imul(state ^ char.charCodeAt(0), 16777619) >>> 0;
  }
  const deck = phrases.slice();
  for (let index = deck.length - 1; index > 0; index--) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const pick = Math.floor((state / 4294967296) * (index + 1));
    [deck[index], deck[pick]] = [deck[pick], deck[index]];
  }
  return deck;
}

/** A repeatable shuffled deck per character, occasion and session. Sequence starts at zero. */
export function buddyLine(skin, event, sequence = 0, seed = '') {
  const character = Object.hasOwn(lines, skin) ? lines[skin] : lines.pip;
  const phrases = Object.hasOwn(character, event) ? character[event] : character.idle;
  const index = Number.isSafeInteger(sequence) && sequence >= 0 ? sequence : 0;
  const round = Math.floor(index / phrases.length);
  const key = JSON.stringify([seed, skin, event]);
  const deck = shuffled(phrases, key, round);
  if (round > 0 && deck[0] === shuffled(phrases, key, round - 1).at(-1)) {
    // Every deck has at least three entries. Swapping the first two keeps its last
    // card reproducible without replaying earlier rounds after a worker restart.
    [deck[0], deck[1]] = [deck[1], deck[0]];
  }
  return deck[index % deck.length];
}

// Minutes in a steady line describe the span between samples. A periodic
// check cannot know what the person did between those observations.
const contextualLines = {
  pip: {
    returned:['Back on task. Purr.','There’s your work tab again!','You found your way back. Paws up.'],
    afterFocus:['Good checks spanned {m} min. Back?','On-task checks for {m} min. Rejoin?','{m} min between good checks. Back?'],
    lockedAfterFocus:['Good checks spanned {m} min. Tab paused.','Tab paused. Good checks spanned {m} min.','On-task samples span {m} min. Tab paused.'],
    repeat:['Another detour. Reopen your work tab?','Still off task. Park this page?','Psst. Back to your work tab?'],
    locked:['I paused this detour. Back to work?','Paws on pause. Find your work tab?','Detour paused. Your task is waiting.'],
    steady:['On-task checks across {m} min. Purr.','{m} min between good checks. Paws up.','On-task samples span {m} min. Nice!'],
    focused:['{m} min in. This tab fits your task.','{m} min on the timer. Right page!','{m} min in. Purr. Keep this tab.'],
    distracted:['{m} min in. Park this detour?','{m} min on the timer. Back to work?','{m} min in. Reopen your work tab?'],
    allowed:'You allowed this site. Paws off.'
  },
  miso: {
    returned:['Good hop back to your task!','Back in the work pond. Ribbit!','There’s your task again. Hop on!'],
    afterFocus:['Good checks span {m} min. Hop back?','{m} min between good checks. Hop back?','On-task samples span {m} min. Rejoin?'],
    lockedAfterFocus:['Tab paused. Good checks span {m} min.','Good checks spanned {m} min. Pond paused.','On-task samples span {m} min. Tab paused.'],
    repeat:['Another detour. Hop back to work?','Still off task. Switch ponds?','A second look says hop back.'],
    locked:['Detour paused. Hop back to work?','Ribbit. I paused this off-task page.','Page paused. Hop to your task?'],
    steady:['On-task checks span {m} min. Ribbit!','{m} min between good checks. Nice hop!','{m} min of on-task samples. Hop on!'],
    focused:['{m} min in. Good work tab, ribbit!','{m} min on the clock. Good landing!','{m} min in. Your task fits here.'],
    distracted:['{m} min in. Hop back to your task?','{m} min on the clock. Switch ponds?','{m} min in. Park this side trip?'],
    allowed:'Approved lily pad. Hop right in!'
  },
  boba: {
    returned:['Back on task. I see your light!','Your work tab again. Welcome back.','Back with your task. Boo-ray!'],
    afterFocus:['Good checks span {m} min. Float back?','{m} min between good checks. Rejoin?','On-task samples span {m} min. Back?'],
    lockedAfterFocus:['Tab paused. Good checks span {m} min.','Good checks spanned {m} min. Drift paused.','On-task samples span {m} min. Tab paused.'],
    repeat:['Another drift. Float back to work?','Still off task. Find your work tab?','Another detour. Leave it for later?'],
    locked:['I paused this drift. Back to work?','Detour paused. Find your work tab?','Tab paused. Your task is this way.'],
    steady:['On-task checks span {m} min. Glow on!','{m} min between good checks. Boo-ray!','Steady samples across {m} min. Nice!'],
    focused:['{m} min in. Your task fits here.','{m} min on the timer. Right tab!','{m} min in. Keep this work tab.'],
    distracted:['{m} min in. Float back to work?','{m} min on the clock. Park this tab?','{m} min in. Back to your task?'],
    allowed:'You allowed this site. Float on!'
  }
};

export function checkLine(skin, check, seed) {
  const voice = contextualLines[skin] ?? contextualLines.pip;
  if (check.status === 'allowed') return voice.allowed;
  const key = check.context?.kind === 'elapsed' ? check.status : check.context?.kind;
  const phrases = key && voice[key];
  if (!Array.isArray(phrases)) return buddyLine(skin, check.status, check.lineIndex ?? 0, seed);
  const i = check.lineIndex ?? 0;
  const deck = shuffled(phrases, [seed,skin,key,Math.floor(i/phrases.length)].join('/'), 0);
  return deck[i % deck.length].replace('{m}', String(check.context.minutes));
}
