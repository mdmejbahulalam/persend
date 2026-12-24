"use client";
import { Dialog, Input } from "@persend/ui";
import { useState } from "react";
import { emojiUrl, useEmojis } from "../../lib/collaboration";
import { useWorkspace } from "../workspace";

// Each entry is the emoji followed by the words it can be found by.
const list = (text: string) => text.split(",").map((entry) => {
  const [emoji, ...words] = entry.trim().split(" ");
  return { emoji: emoji!, words: words.join(" ") };
});

const GROUPS = [
  { name: "Faces", items: list("😀 grin smile happy,😃 smiley happy,😄 laugh happy,😁 beam,😆 haha,😅 sweat relief,🤣 rofl rolling,😂 joy tears laugh,🙂 slight smile,🙃 upside down,😉 wink,😊 blush,😇 angel,🥰 love hearts,😍 heart eyes,🤩 star struck,😘 kiss,😋 yum tasty,😛 tongue,😜 wink tongue,🤪 zany,🤗 hug,🤭 giggle,🤫 quiet shush,🤔 thinking hmm,🤐 zip,🤨 raised eyebrow,😐 neutral,😑 expressionless,😶 speechless,😏 smirk,😒 unamused,🙄 eye roll,😬 grimace,😌 relieved,😔 sad pensive,😪 sleepy,😴 sleeping,😷 mask sick,🤒 ill fever,🤯 mind blown,🥳 party celebrate,😎 cool sunglasses,🤓 nerd,🧐 monocle,😕 confused,😟 worried,🙁 frown,😮 wow surprised,😲 astonished,😳 flushed,🥺 pleading,😢 cry,😭 sob,😱 scream,😖 confounded,😞 disappointed,😩 weary,😫 tired,🥱 yawn,😤 huff,😡 angry,🤬 swear,💀 skull dead,💩 poop,🤖 robot,👻 ghost") },
  { name: "Hands and people", items: list("👍 thumbs up yes +1,👎 thumbs down no -1,👌 ok perfect,✌️ peace victory,🤞 fingers crossed luck,🤝 handshake deal,👏 clap applause,🙌 raised hands hooray,👐 open hands,🤲 palms,🙏 pray please thanks,💪 muscle strong,👋 wave hello bye,🤚 raised back hand,✋ stop hand,🖖 vulcan,👈 left,👉 right,👆 up,👇 down,☝️ one,✊ fist,👊 punch,🤙 call me,✍️ writing,👀 eyes looking,🧠 brain,🫡 salute,🙋 me question,🙇 bow sorry,🤷 shrug,🤦 facepalm,👨‍💻 developer coding,👩‍💻 developer coding,🧑‍🤝‍🧑 people together") },
  { name: "Hearts and signs", items: list("❤️ heart love,🧡 orange heart,💛 yellow heart,💚 green heart,💙 blue heart,💜 purple heart,🖤 black heart,💔 broken heart,💯 hundred,✅ check done yes,☑️ ballot check,✔️ tick,❌ cross no,❓ question,❗ exclamation important,⚠️ warning,🚫 forbidden,🔴 red,🟠 orange,🟡 yellow,🟢 green,🔵 blue,🟣 purple,⭐ star,🌟 glowing star,✨ sparkles,🔥 fire hot,💥 boom,💡 idea bulb,📌 pin,🔔 bell,🔕 muted,➕ plus,➖ minus,🔁 repeat,⏳ waiting,⏰ alarm,🆗 ok,🆕 new,🔒 lock,🔓 unlock") },
  { name: "Work and things", items: list("🎉 tada party,🎊 confetti,🎈 balloon,🎁 gift,🏆 trophy win,🥇 first gold,🎯 target goal,🚀 rocket launch ship,✈️ plane travel,🚗 car,🏠 home remote,🏢 office,💻 laptop,🖥️ desktop,📱 phone,⌨️ keyboard,🐛 bug,🔧 wrench fix,🔨 hammer build,⚙️ gear settings,🧪 test experiment,📦 package release,📝 memo note,📄 document,📁 folder,📎 paperclip,📅 calendar date,📈 chart up growth,📉 chart down,📊 bar chart,💰 money,💳 card,📧 email,📣 megaphone announce,🔍 search,🔗 link,🗑️ bin delete,☕ coffee,🍵 tea,🍺 beer,🍕 pizza,🍔 burger,🍚 rice,🍜 noodles,🎂 cake birthday,🍎 apple,🌧️ rain,☀️ sun,🌙 moon night,🌈 rainbow,🌱 seedling,🌴 holiday palm,🐶 dog,🐱 cat,🦄 unicorn,🐢 turtle slow,🎧 headphones focus,🎵 music,📷 camera,🎥 video,🏃 running,🛌 bed off,🤒 sick") },
];

/** An emoji as stored: itself, or the :name: of one of the workspace's own. */
export function Emoji({ value }: { value: string }) {
  const { org } = useWorkspace();
  const name = /^:([a-z0-9_-]+):$/.exec(value)?.[1];
  return name
    // eslint-disable-next-line @next/next/no-img-element -- private, permission-checked image
    ? <img src={emojiUrl(org.id, name)} alt={value} title={value} className="inline-block size-5 object-contain align-text-bottom" />
    : <>{value}</>;
}

export function EmojiPicker({ open, title, onClose, onPick }: { open: boolean; title: string; onClose: () => void; onPick: (value: string) => void }) {
  const { org } = useWorkspace();
  const custom = useEmojis(org.id).data ?? [];
  const [search, setSearch] = useState("");
  const q = search.trim().toLowerCase().replace(/:/g, "");
  const choose = (value: string) => { onPick(value); setSearch(""); onClose(); };
  const cell = (value: string, name: string) => (
    <button key={value + name} type="button" title={name} aria-label={name} onClick={() => choose(value)}
      className="flex size-9 items-center justify-center rounded-md text-xl hover:bg-sidebar"><Emoji value={value} /></button>
  );
  const groups = [
    { name: "This workspace", items: custom.filter((e) => e.name.includes(q)).map((e) => cell(`:${e.name}:`, e.name)) },
    ...GROUPS.map((g) => ({ name: g.name, items: g.items.filter((e) => e.words.includes(q)).map((e) => cell(e.emoji, e.words)) })),
  ].filter((g) => g.items.length);
  return (
    <Dialog open={open} title={title} onClose={onClose}>
      <Input label="Search emoji" type="search" autoFocus value={search} onChange={(e) => setSearch(e.target.value)} />
      <div className="max-h-72 overflow-y-auto">
        {groups.map((g) => (
          <section key={g.name}>
            <h3 className="py-1 text-xs font-medium text-muted">{g.name}</h3>
            <div className="flex flex-wrap">{g.items}</div>
          </section>
        ))}
        {!groups.length && <p className="text-[13px] text-muted">No emoji match.</p>}
      </div>
    </Dialog>
  );
}
