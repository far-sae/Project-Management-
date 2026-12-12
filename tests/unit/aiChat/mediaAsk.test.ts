// @vitest-environment node
// "Make a reel for me" on the AI page: which words ask for it, which agent
// takes it, and how what the AI wrote about it is checked and cut to size.
import { describe, expect, it } from 'vitest';
import {
  AGENTS, AGENT_IDS, MEDIA_CAPTION_MAX, MEDIA_CLOSED_MESSAGE, asksForMedia, mediaAskOf, mediaOnly, routeAgents,
} from '../../../api/_automation/shared/aiChat';
import { ABOUT_MAX } from '../../../api/_social/shared/compose';

const ALL = [...AGENT_IDS];

describe('asking for a reel or a picture', () => {
  it('is heard in the words people really type', () => {
    for (const message of [
      'make a reel for me',
      'Make a reel about our December whitening offer',
      'make me a 15 second video for Instagram',
      'make a picture post for the new opening hours',
      'create a short video about Kestrel Gym',
      'can you make a 30-second reel for TikTok?',
      'generate an image for the winter offer',
      'please make us a new reel',
    ]) expect(asksForMedia(message), message).toBe(true);
  });

  it('is not heard in a video call, a task about a video, or other work', () => {
    for (const message of [
      'make a video call with Dana',
      'plan a video meeting with Priya on Friday',
      'create a task to make a video for the launch',
      'add a reminder to make a reel next week',
      'make a new project called Website',
      'draft an email campaign about our winter offer',
      'how many videos did we post?',
    ]) expect(asksForMedia(message), message).toBe(false);
  });

  it('goes to the Social agent, also when a customer is only who it is for', () => {
    expect(routeAgents('make a reel for me', ALL)).toEqual(['social']);
    expect(routeAgents('make me a 15 second video for Instagram', ALL)).toEqual(['social']);
    expect(routeAgents('make a picture post for our December offer', ALL)).toEqual(['social']);
    expect(routeAgents('make a reel about our whitening offer for our clients', ALL)).toEqual(['social']);
    // Somebody without the Social agent: it goes where a request that names nothing goes.
    expect(routeAgents('make a reel for me', ['projects', 'reports'])).toEqual(['projects']);
    // Other work in the same message keeps its own agent.
    expect(routeAgents('make a reel about the offer and create a project for the shoot', ALL)).toEqual(['social', 'projects']);
  });

  it('knows a message that asks for nothing else', () => {
    expect(mediaOnly('make a reel about our December whitening offer')).toBe(true);
    expect(mediaOnly('make me a 15 second video for Instagram, for our clients')).toBe(true);
    expect(mediaOnly('make a reel about the offer and create a project for the shoot')).toBe(false);
    expect(mediaOnly('create a project for the shoot')).toBe(false);
  });

  it('the Social agent plans it; the Email agent still says it never sends', () => {
    const social = AGENTS.find((a) => a.id === 'social');
    expect(social?.kinds).toContain('make_media');
    expect(social?.line).toMatch(/reels/i);
    expect(AGENTS.find((a) => a.id === 'email')?.line).toMatch(/never sends/i);
    expect(AGENTS.filter((a) => a.kinds.includes('make_media')).map((a) => a.id)).toEqual(['social']);
  });

  it('says who it is for in one plain sentence', () => {
    expect(MEDIA_CLOSED_MESSAGE).toBe('Making reels is for people with the Social agent and Social media. Ask the owner on the Team page.');
  });
});

describe('what the AI wrote about a reel, checked', () => {
  const reel = { media: 'video', seconds: 8, speaks: false, about: 'December whitening offer at Harbour Dental', caption: 'A brighter smile for Christmas.' };

  it('a video keeps one of the four lengths: 8 when none is said, the nearest for another', () => {
    expect(mediaAskOf(reel)).toEqual(reel);
    expect(mediaAskOf({ ...reel, seconds: 15 })?.seconds).toBe(15);
    expect(mediaAskOf({ ...reel, seconds: 30 })?.seconds).toBe(30);
    expect(mediaAskOf({ ...reel, seconds: 0 })?.seconds).toBe(8);
    expect(mediaAskOf({ ...reel, seconds: 'long' })?.seconds).toBe(8);
    expect(mediaAskOf({ ...reel, seconds: 10 })?.seconds).toBe(8);
    expect(mediaAskOf({ ...reel, seconds: 12 })?.seconds).toBe(15);
    expect(mediaAskOf({ ...reel, seconds: 25 })?.seconds).toBe(20);
    expect(mediaAskOf({ ...reel, seconds: 600 })?.seconds).toBe(30);
    expect(mediaAskOf({ ...reel, seconds: -4 })?.seconds).toBe(8);
  });

  it('a voice speaks only in a video of 8 seconds', () => {
    expect(mediaAskOf({ ...reel, speaks: true })?.speaks).toBe(true);
    expect(mediaAskOf({ ...reel, speaks: true, seconds: 15 })?.speaks).toBe(false);
    expect(mediaAskOf({ ...reel, speaks: 'yes' })?.speaks).toBe(false);
    expect(mediaAskOf({ ...reel, media: 'image', speaks: true })).toMatchObject({ media: 'image', seconds: 0, speaks: false });
  });

  it('the words are cut to the length the Studio takes, on one line', () => {
    const long = mediaAskOf({ ...reel, about: `  Our\n offer ${'x'.repeat(900)}`, caption: 'y'.repeat(900) });
    expect(long?.about.length).toBe(ABOUT_MAX);
    expect(long?.about.startsWith('Our offer x')).toBe(true);
    expect(long?.caption.length).toBe(MEDIA_CAPTION_MAX);
  });

  it('nothing to make is nothing: no kind, or no words', () => {
    expect(mediaAskOf({ ...reel, media: 'hologram' })).toBeNull();
    expect(mediaAskOf({ ...reel, about: ' ', caption: '' })).toBeNull();
    // With only a caption idea, that is what it is about.
    expect(mediaAskOf({ ...reel, about: '' })?.about).toBe('A brighter smile for Christmas.');
  });
});
