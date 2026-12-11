// The free simple video maker: pictures and words in, a video out, made in the
// browser. The real drawing needs a canvas and MediaRecorder, which the test
// browser lacks, so a stand-in maker is passed in.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SimpleVideoMaker, type SimpleVideoMake } from '@/components/social/SimpleVideoMaker';
import type { SimpleVideoOutput } from '@/lib/simpleVideoRender';

const photo = (name: string, type = 'image/jpeg', size = 1000) => {
  const file = new File(['x'.repeat(Math.max(0, Math.min(size, 10)))], name, { type });
  Object.defineProperty(file, 'size', { value: size });
  return file;
};
const choose = (...files: File[]) => fireEvent.change(screen.getByLabelText('Choose pictures'), { target: { files } });
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const makeButton = () => screen.getByRole('button', { name: 'Make the video' }) as HTMLButtonElement;

/** A stand-in maker the test finishes by hand. */
function fakeMaker() {
  let finish: (video: SimpleVideoOutput) => void = () => {};
  let fail: (error: unknown) => void = () => {};
  let progress: (done: number) => void = () => {};
  let signal: AbortSignal | undefined;
  const make = vi.fn<SimpleVideoMake>((input) => {
    progress = input.onProgress ?? (() => {});
    signal = input.signal;
    return new Promise<SimpleVideoOutput>((resolve, reject) => { finish = resolve; fail = reject; });
  });
  return {
    make,
    finish: (video: Partial<SimpleVideoOutput> = {}) => act(() => finish({ blob: new Blob(['v'], { type: 'video/mp4' }), mime: 'video/mp4', seconds: 15, webmOnly: false, ...video })),
    fail: (error: unknown) => act(() => fail(error)),
    progress: (done: number) => act(() => progress(done)),
    signal: () => signal,
  };
}

let urls = 0;
beforeEach(() => {
  urls = 0;
  URL.createObjectURL = vi.fn(() => `blob:test-${(urls += 1)}`);
  URL.revokeObjectURL = vi.fn();
});
afterEach(cleanup);

describe('SimpleVideoMaker', () => {
  it('cannot make a video until a picture is chosen', () => {
    render(<SimpleVideoMaker onDone={vi.fn()} make={fakeMaker().make} />);
    expect(makeButton().disabled).toBe(true);
    choose(photo('smile.jpg'));
    expect(makeButton().disabled).toBe(false);
    expect(screen.getByRole('img', { name: 'Picture 1' })).toBeTruthy();
    expect(screen.getByText('1 of 5 pictures')).toBeTruthy();
  });

  it('takes JPG, PNG and WebP only, up to 5, and says why the others were left out', () => {
    render(<SimpleVideoMaker onDone={vi.fn()} make={fakeMaker().make} />);
    choose(photo('a.gif', 'image/gif'));
    expect(screen.getByRole('alert').textContent).toBe('a.gif: Choose a JPG, PNG or WebP picture.');
    choose(...['1', '2', '3', '4', '5', '6'].map((n) => photo(`${n}.png`, 'image/png')));
    expect(screen.getAllByRole('img')).toHaveLength(5);
    expect(screen.getByRole('alert').textContent).toBe('Up to 5 pictures. The others were left out.');
    expect(screen.queryByRole('button', { name: 'Add pictures' })).toBeNull();
  });

  it('removes a picture and lets go of its preview', () => {
    render(<SimpleVideoMaker onDone={vi.fn()} make={fakeMaker().make} />);
    choose(photo('a.jpg'), photo('b.jpg'));
    fireEvent.click(screen.getByRole('button', { name: 'Remove picture 1' }));
    expect(screen.getAllByRole('img')).toHaveLength(1);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:test-1');
  });

  it('fills the words from the Studio, and takes new ones when they change', () => {
    const { rerender } = render(<SimpleVideoMaker onDone={vi.fn()} make={fakeMaker().make} hook="Smile brighter" caption="Book at Harbour Dental." />);
    expect((screen.getByLabelText('First line (the hook)') as HTMLInputElement).value).toBe('Smile brighter');
    expect((screen.getByLabelText('Caption') as HTMLTextAreaElement).value).toBe('Book at Harbour Dental.');
    rerender(<SimpleVideoMaker onDone={vi.fn()} make={fakeMaker().make} hook="Train with Kestrel Gym" caption="First week free." />);
    expect((screen.getByLabelText('First line (the hook)') as HTMLInputElement).value).toBe('Train with Kestrel Gym');
    expect((screen.getByLabelText('Caption') as HTMLTextAreaElement).value).toBe('First week free.');
  });

  it('says when some caption lines will not fit in the time chosen', () => {
    render(<SimpleVideoMaker onDone={vi.fn()} make={fakeMaker().make} />);
    type('First line (the hook)', 'Join Kestrel Gym');
    type('Caption', 'One. Two. Three. Four.');
    fireEvent.click(screen.getByRole('radio', { name: '8 seconds' }));
    expect(screen.getByText('Only the first 2 caption lines fit in 8 seconds. Choose a longer video to show all 4.')).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: '15 seconds' }));
    expect(screen.queryByText(/caption lines fit/)).toBeNull();
  });

  it('makes the video with a progress bar, shows it, and hands it over', async () => {
    const maker = fakeMaker();
    const onDone = vi.fn();
    render(<SimpleVideoMaker onDone={onDone} make={maker.make} />);
    const pictures = [photo('chair.jpg'), photo('smile.webp', 'image/webp')];
    choose(...pictures);
    type('First line (the hook)', 'Smile brighter this winter!');
    type('Caption', 'Whitening is 20% off. Book at Harbour Dental.\n#smile');
    fireEvent.click(screen.getByRole('radio', { name: '20 seconds' }));
    fireEvent.click(makeButton());

    expect(maker.make).toHaveBeenCalledTimes(1);
    expect(maker.make.mock.calls[0][0]).toMatchObject({
      pictures, hook: 'Smile brighter this winter!', lines: ['Whitening is 20% off.', 'Book at Harbour Dental.'], seconds: 20,
    });
    await maker.progress(0.45);
    const bar = screen.getByRole('progressbar', { name: 'Making the video' });
    expect(bar.getAttribute('aria-valuenow')).toBe('45');
    expect(screen.getByText('Making the video… 45%')).toBeTruthy();
    // Nothing can be changed while it is being made.
    expect((screen.getByLabelText('Caption') as HTMLTextAreaElement).disabled).toBe(true);

    await maker.finish({ seconds: 20 });
    const video = screen.getByLabelText('Your video') as HTMLVideoElement;
    expect(video.tagName).toBe('VIDEO');
    expect(video.getAttribute('src')).toMatch(/^blob:test-/);
    expect(screen.queryByText(/WebM/)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Use this video' }));
    expect(onDone).toHaveBeenCalledTimes(1);
    const done = onDone.mock.calls[0][0];
    expect(done.mime).toBe('video/mp4');
    expect(done.seconds).toBe(20);
    expect(done.file).toBeInstanceOf(File);
    expect(done.file.name).toBe('smile-brighter-this-winter.mp4');
    expect(done.file.type).toBe('video/mp4');
  });

  it('warns when the browser could only make WebM', async () => {
    const maker = fakeMaker();
    render(<SimpleVideoMaker onDone={vi.fn()} make={maker.make} />);
    choose(photo('a.jpg'));
    fireEvent.click(makeButton());
    await maker.finish({ mime: 'video/webm', webmOnly: true, blob: new Blob(['v'], { type: 'video/webm' }) });
    expect(screen.getByText(/This browser can only make a WebM video; Instagram and TikTok may not take it/)).toBeTruthy();
  });

  it('makes it again and lets go of the old video', async () => {
    const maker = fakeMaker();
    render(<SimpleVideoMaker onDone={vi.fn()} make={maker.make} />);
    choose(photo('a.jpg'));
    fireEvent.click(makeButton());
    await maker.finish();
    const firstUrl = (screen.getByLabelText('Your video') as HTMLVideoElement).getAttribute('src');
    fireEvent.click(screen.getByRole('button', { name: 'Make it again' }));
    expect(maker.make).toHaveBeenCalledTimes(2);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(firstUrl);
    expect(screen.queryByLabelText('Your video')).toBeNull();
  });

  it('shows a plain message when it fails, never the raw error', async () => {
    const maker = fakeMaker();
    render(<SimpleVideoMaker onDone={vi.fn()} make={maker.make} />);
    choose(photo('a.jpg'));
    fireEvent.click(makeButton());
    await maker.fail(new TypeError('ctx.drawImage is not a function'));
    expect(screen.getByRole('alert').textContent).toBe('The video could not be made. Please try again.');
    expect(screen.queryByText(/drawImage/)).toBeNull();
    expect(makeButton().disabled).toBe(false);
  });

  it('shows our own sentence when the browser cannot record', async () => {
    const maker = fakeMaker();
    render(<SimpleVideoMaker onDone={vi.fn()} make={maker.make} />);
    choose(photo('a.jpg'));
    fireEvent.click(makeButton());
    await maker.fail(new Error('This browser cannot make videos. Please use Chrome or Safari.'));
    expect(screen.getByRole('alert').textContent).toBe('This browser cannot make videos. Please use Chrome or Safari.');
  });

  it('stops when asked, without an error', async () => {
    const maker = fakeMaker();
    render(<SimpleVideoMaker onDone={vi.fn()} make={maker.make} />);
    choose(photo('a.jpg'));
    fireEvent.click(makeButton());
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(maker.signal()?.aborted).toBe(true);
    await maker.fail(new DOMException('stopped', 'AbortError'));
    await waitFor(() => expect(makeButton().disabled).toBe(false));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('progressbar')).toBeNull();
  });

  it('stops making the video when it is closed', () => {
    const maker = fakeMaker();
    const { unmount } = render(<SimpleVideoMaker onDone={vi.fn()} make={maker.make} />);
    choose(photo('a.jpg'));
    fireEvent.click(makeButton());
    unmount();
    expect(maker.signal()?.aborted).toBe(true);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:test-1');
  });
});
