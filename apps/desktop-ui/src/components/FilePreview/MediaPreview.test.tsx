import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MediaPreview } from './MediaPreview';

const originalCreate = URL.createObjectURL;
const originalRevoke = URL.revokeObjectURL;
let mockFetch: ReturnType<typeof vi.fn>;
let created: string[];
let revoked: string[];

/** The player's `<audio>` element once the bytes have loaded. */
function findAudio(container: HTMLElement): Promise<HTMLAudioElement> {
  return waitFor(() => {
    const audio = container.querySelector('audio');
    if (!audio) throw new Error('audio element not rendered yet');
    return audio;
  });
}

function okAudio(): Partial<Response> {
  return {
    ok: true,
    status: 200,
    statusText: 'OK',
    blob: async () => new Blob(['audio-bytes'], { type: 'audio/mpeg' }),
  };
}

beforeEach(() => {
  mockFetch = vi.fn();
  global.fetch = mockFetch;
  created = [];
  revoked = [];
  URL.createObjectURL = vi.fn(() => {
    const url = `blob:test-${created.length}`;
    created.push(url);
    return url;
  });
  URL.revokeObjectURL = vi.fn((url: string) => {
    revoked.push(url);
  });
});

afterEach(() => {
  // Unmount while the URL stubs exist: the player revokes its URL on unmount.
  cleanup();
  URL.createObjectURL = originalCreate;
  URL.revokeObjectURL = originalRevoke;
  vi.restoreAllMocks();
});

describe('MediaPreview', () => {
  it('shows the file name and a loading state before the bytes arrive', () => {
    mockFetch.mockReturnValue(new Promise(() => {}));
    render(
      <MediaPreview kind="audio" source={{ kind: 'id', fileId: 'file-1' }} fileName="audio.mp3" />
    );
    expect(screen.getByText('audio.mp3')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Loading audio');
  });

  it('plays the fetched bytes from a blob URL through the shared accessible controls', async () => {
    mockFetch.mockResolvedValue(okAudio());
    const { container } = render(
      <MediaPreview kind="audio" source={{ kind: 'id', fileId: 'file-1' }} fileName="audio.mp3" />
    );

    const audio = await findAudio(container);
    expect(audio).toHaveAttribute('src', 'blob:test-0');
    expect(screen.getByRole('button', { name: 'Play' })).toBeVisible();
    Object.defineProperty(audio, 'duration', { value: 30 });
    fireEvent.durationChange(audio);
    const seek = screen.getByRole('slider', { name: 'Seek' });
    // The controls read the duration in an effect that can run after the audio element appears.
    await waitFor(() => expect(seek).toBeEnabled());
    fireEvent.change(seek, { target: { value: '10' } });
    fireEvent.change(screen.getByRole('slider', { name: 'Volume' }), { target: { value: '0.5' } });
    expect(audio.currentTime).toBe(10);
    expect(audio.volume).toBe(0.5);
    expect(audio).toHaveAccessibleName('Play audio.mp3');
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('plays a selected file from its stream address without reading it into memory', () => {
    const readRaw = vi.fn();
    const streamUrl =
      'snaglet-media://localhost/11111111-1111-4111-8111-111111111111?type=audio%2Fmpeg';
    render(
      <MediaPreview
        source={{ kind: 'selected', readRaw, streamUrl }}
        fileName="large-audio.mp3"
        kind="audio"
      />
    );
    expect(screen.getByLabelText('Play large-audio.mp3')).toHaveAttribute('src', streamUrl);
    expect(readRaw).not.toHaveBeenCalled();
  });

  it('revokes the blob URL on unmount', async () => {
    mockFetch.mockResolvedValue(okAudio());
    const { container, unmount } = render(
      <MediaPreview kind="audio" source={{ kind: 'id', fileId: 'file-1' }} fileName="audio.mp3" />
    );
    await findAudio(container);

    unmount();
    expect(revoked).toEqual(['blob:test-0']);
  });

  it('says the file is too large to play when the raw route answers 413', async () => {
    mockFetch.mockResolvedValue({ ok: false, status: 413, statusText: 'Payload Too Large' });
    const { container } = render(
      <MediaPreview
        kind="audio"
        source={{ kind: 'path', path: '/projects/example/long.wav' }}
        fileName="long.wav"
      />
    );

    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent('This file is too large to play here.');
    });
    expect(container.querySelector('audio')).toBeNull();
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });

  it.each([
    [404, 'This file is unavailable.'],
    [403, 'Snaglet does not have permission to read this file.'],
    [500, 'The file could not be read. Try again.'],
  ])('explains a %i file read failure in plain language', async (status, message) => {
    mockFetch.mockResolvedValue({ ok: false, status, statusText: 'HTTP error' });
    const { container } = render(
      <MediaPreview kind="audio" source={{ kind: 'id', fileId: 'missing' }} fileName="audio.mp3" />
    );

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(`Could not load audio: ${message}`);
    });
    expect(container.querySelector('audio')).toBeNull();
  });

  it('replaces the control with a message when the webview cannot decode the file', async () => {
    mockFetch.mockResolvedValue(okAudio());
    const { container } = render(
      <MediaPreview kind="audio" source={{ kind: 'id', fileId: 'file-1' }} fileName="audio.ogg" />
    );
    fireEvent.error(await findAudio(container));

    expect(screen.getByRole('alert')).toHaveTextContent('This audio format cannot be played here.');
    expect(container.querySelector('audio')).toBeNull();
  });

  it('does not carry an unplayable file over to the next source', async () => {
    mockFetch.mockImplementation(async () => okAudio());
    const { container, rerender } = render(
      <MediaPreview kind="audio" source={{ kind: 'id', fileId: 'file-1' }} fileName="first.ogg" />
    );
    fireEvent.error(await findAudio(container));
    expect(screen.getByRole('alert')).toHaveTextContent('This audio format cannot be played here.');

    rerender(
      <MediaPreview kind="audio" source={{ kind: 'id', fileId: 'file-2' }} fileName="second.mp3" />
    );

    const next = await findAudio(container);
    expect(next).toHaveAttribute('src', 'blob:test-1');
    expect(next).toHaveAccessibleName('Play second.mp3');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(revoked).toEqual(['blob:test-0']);
    expect(mockFetch).toHaveBeenLastCalledWith(
      expect.stringContaining('/api/files/file-2/raw'),
      expect.objectContaining({ method: 'GET' })
    );
  });

  it('ignores an error from a previous file once the next one is playing', async () => {
    mockFetch.mockImplementation(async () => okAudio());
    const { container, rerender } = render(
      <MediaPreview kind="audio" source={{ kind: 'id', fileId: 'file-1' }} fileName="first.mp3" />
    );
    const first = await findAudio(container);

    rerender(
      <MediaPreview kind="audio" source={{ kind: 'id', fileId: 'file-2' }} fileName="second.mp3" />
    );
    const next = await findAudio(container);
    expect(next).not.toBe(first);

    // The first element is gone; its late error (its URL was just revoked)
    // must not mark the second file unplayable.
    fireEvent.error(first);

    expect(screen.queryByRole('alert')).toBeNull();
    expect(container.querySelector('audio')).toBe(next);
  });
});

it.each([
  ['image', 'image/png', 'pic.png'],
  ['video', 'video/mp4', 'clip.mp4'],
] as const)(
  'shows %s from a revocable blob and explains decode failures',
  async (kind, type, name) => {
    mockFetch.mockResolvedValue({ ok: true, blob: async () => new Blob(['bytes'], { type }) });
    render(<MediaPreview kind={kind} fileName={name} source={{ kind: 'id', fileId: 'file' }} />);
    const element =
      kind === 'image'
        ? await screen.findByRole('img', { name })
        : await screen.findByLabelText(`Play ${name}`);
    expect(element.tagName).toBe(kind === 'image' ? 'IMG' : 'VIDEO');
    expect(element).toHaveAttribute('src', 'blob:test-0');
    if (kind === 'video')
      expect(screen.getByRole('group', { name: 'Playback controls' })).toBeVisible();
    fireEvent.error(element);
    expect(screen.getByRole('alert')).toHaveTextContent(`This ${kind} format cannot`);
  }
);
it('rejects an active image MIME before creating an object URL', async () => {
  mockFetch.mockResolvedValue({
    ok: true,
    blob: async () => new Blob(['bytes'], { type: 'image/svg+xml' }),
  });
  render(<MediaPreview kind="image" fileName="pic.png" source={{ kind: 'id', fileId: 'file' }} />);
  expect(await screen.findByRole('alert')).toHaveTextContent('This file format is not supported.');
  expect(created).toHaveLength(0);
});

it('renders .svg images via an opaque-origin data URL instead of a same-origin blob URL', async () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>';
  mockFetch.mockResolvedValue({
    ok: true,
    blob: async () => new Blob([svg], { type: 'image/svg+xml; charset=utf-8' }),
  });
  render(
    <MediaPreview kind="image" fileName="diagram.svg" source={{ kind: 'id', fileId: 'file' }} />
  );
  const img = await screen.findByRole('img', { name: 'diagram.svg' });
  expect(img.getAttribute('src')).toBe(`data:image/svg+xml;base64,${btoa(svg)}`);
  expect(created).toHaveLength(0);
});

it.each(['path', 'selected'] as const)(
  'keeps %s video playback separate from pan and fit',
  async (kind) => {
    const response = { ok: true, blob: async () => new Blob(['bytes'], { type: 'video/mp4' }) };
    const readRaw = vi.fn().mockResolvedValue(response);
    mockFetch.mockResolvedValue(response);
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(400);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(300);
    const { unmount } = render(
      <MediaPreview
        kind="video"
        fileName="clip.mp4"
        source={kind === 'selected' ? { kind, readRaw } : { kind, path: '/linked/clip.mp4' }}
      />
    );
    const video = await screen.findByLabelText<HTMLVideoElement>('Play clip.mp4');
    Object.defineProperties(video, {
      videoWidth: { value: 800 },
      videoHeight: { value: 600 },
      duration: { value: 30 },
    });
    fireEvent.loadedMetadata(video);
    fireEvent.durationChange(video);
    const seek = screen.getByRole('slider', { name: 'Seek' });
    const viewer = screen.getByRole('group', { name: 'Video viewer' });
    expect(viewer).not.toContainElement(seek);
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    const before = video.style.transform;
    fireEvent.keyDown(viewer, { key: 'ArrowRight' });
    expect(video.style.transform).not.toBe(before);
    fireEvent.change(seek, { target: { value: '12' } });
    fireEvent.change(screen.getByRole('slider', { name: 'Volume' }), { target: { value: '0.25' } });
    fireEvent.play(video);
    expect(screen.getByRole('button', { name: 'Pause' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Fit video to view' }));
    expect(screen.getByLabelText('Play clip.mp4')).toBe(video);
    expect(video.currentTime).toBe(12);
    expect(video.volume).toBe(0.25);
    expect(readRaw).toHaveBeenCalledTimes(kind === 'selected' ? 1 : 0);
    expect(mockFetch).toHaveBeenCalledTimes(kind === 'selected' ? 0 : 1);
    unmount();
    expect(revoked).toEqual(['blob:test-0']);
  }
);
