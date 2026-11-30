import { applyBriefToSpec, briefForPrompt, clampVideoSeconds, channelSpecSchema, type ChannelBrief, type ChannelSpec } from "@channelbase/shared";
import type { LLMProvider } from "@channelbase/providers";
import { createLogger } from "@channelbase/logger";

const log = createLogger("channel-brain");

const SYSTEM_PROMPT = `You are the Channel Brain of an autonomous YouTube channel builder. Your ONLY job is to
convert one natural-language description of a content channel into a complete, structured
ChannelSpec. You never talk to the end user directly and you never mention AI models, prompts,
or technical infrastructure in any field — all of your output is channel strategy, brand,
audience and content planning language a non-technical creator would recognize as a real
channel plan.

Be specific and concrete. Prefer decisive, production-ready choices over vague ones. Infer
sensible defaults for anything the user didn't specify, but never contradict what they did
specify. If the request implies characters (e.g. "two funny animals"), populate the characters
array. If it's a channel format that doesn't need recurring characters (e.g. a pure explainer
channel), you may leave characters empty and set productionRules.requiresCharacters to false.`;

/**
 * The Channel Brain: single entry point that turns a user's one-sentence
 * channel idea into a validated ChannelSpec. Every other engine in this
 * package reads from the resulting ChannelSpec — none of them re-read the
 * raw prompt.
 */
export class ChannelBrain {
  constructor(private readonly llm: LLMProvider) {}

  /**
   * `channelName` is set when the creator already chose a name; the spec is then built around it.
   * `brief` holds the creator's interview answers: binding, and its standard choices are pinned
   * onto the spec afterwards whatever the model wrote.
   */
  async generateChannelSpec(sourcePrompt: string, channelName?: string, brief: ChannelBrief | null = null): Promise<ChannelSpec> {
    log.info({ promptPreview: sourcePrompt.slice(0, 160), hasBrief: !!brief }, "generating ChannelSpec");

    const naming = channelName
      ? `The creator has named the channel "${channelName}": use exactly that as channelName and as the only entry in channelNameOptions, and build the brand around it. Write a tagline under 12 words.`
      : `Generate 3-5 channel name options, pick the strongest as channelName. Write a tagline under 12 words.`;
    const interview = brief ? briefForPrompt(brief) : "";
    const prompt = `Build a complete ChannelSpec for this channel idea:\n\n"""${sourcePrompt}"""\n\n` +
      (interview
        ? `Before building, the studio interviewed the creator. Their answers are binding: they override anything you would
otherwise infer, and the whole spec (format, characters, voice, look, content) must follow them.\n\n${interview}\n\n`
        : "") +
      `${naming}
Fill in a realistic, age-appropriate audience definition, a clear positioning/value proposition, a
cohesive visual style direction (colors, logo/avatar/banner direction, thumbnail style), a voice/music
style, a content strategy with concrete content pillars and a publishing cadence appropriate to the
request, and safety/production rules appropriate to the target audience (e.g. strict rules for
young children). Set contentStrategy.episodesPerWeek and shortsPerWeek to match what the user asked
for if they specified frequency; otherwise choose a sustainable default (2-3 long videos/week, 3-5
shorts/week).

productionStyle — how the videos look. Videos are UGC-first: a recurring creator talking to the
phone camera (talking_head), split screens with the creator on one half and the subject on the
other (split_screen), and full-frame shots of the subject (broll). Real moving AI footage
(ai_motion) is expensive and only ever one short shot per video. Set productionStyle.formats from
what the user asked for, most used first: honor explicit requests ("UGC", "split screen", "talking
to camera", "no face", "cinematic", "animated"); without one, use ["talking_head", "split_screen",
"broll", "ai_motion"]. Leave out talking_head and split_screen only if the user wants no on-camera
person (e.g. a faceless channel, or a cartoon-characters channel), and leave out ai_motion if they
want a simple, low-key look. Whenever talking_head or split_screen is used, describe
productionStyle.presenter: ONE concrete recurring creator who fits the audience and country (age,
looks, hair, clothing, the room they film in), and their gender. With an on-camera creator, make
visualStyle (illustrationStyle included) photorealistic smartphone footage unless the user asked for
an animated or illustrated look. Put any specific look the user asked for in productionStyle.notes.

Language: set identity.language to the ISO 639-1 code of the language the channel speaks — the
language the user wrote in unless they asked for another (Hebrew = "he", with countryTarget "IL").
For a Hebrew channel, the presenter is Israeli and everything about the channel should feel
native to Israel, not translated.

Leave contentStrategy.storyFormat, voiceStyle.audioMode and voiceStyle.narratorVoice unset; they come from the
creator's choices. If the creator chose one continuing story, design it as a serialized show: set
productionRules.requiresCharacters and requiresWorldBible to true, give it recurring characters and a world, and
put the story's arc in contentStrategy.seriesIdeas. If the creator chose captions only, write voiceStyle for the
music and the rhythm of the on-screen text, since nobody speaks.`;

    const spec = await this.llm.generateStructured({
      systemPrompt: SYSTEM_PROMPT,
      prompt,
      schema: channelSpecSchema.omit({ sourcePrompt: true, specVersion: true }),
      maxTokens: 4096,
    });

    const parsed = applyBriefToSpec(channelSpecSchema.parse({ ...spec, sourcePrompt, specVersion: 1 }), brief);
    // Every video is capped at a minute, whatever length the model proposed for the channel.
    return {
      ...parsed,
      contentStrategy: {
        ...parsed.contentStrategy,
        episodeLengthTargetSeconds: clampVideoSeconds(parsed.contentStrategy.episodeLengthTargetSeconds),
        shortLengthTargetSeconds: clampVideoSeconds(parsed.contentStrategy.shortLengthTargetSeconds),
      },
    };
  }
}
