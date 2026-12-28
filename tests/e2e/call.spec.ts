import { expect, expectInSync, type Person, test } from './fixtures.ts';

const playingVideos = (person: Person) =>
  person.party.evaluate(
    () =>
      [...document.querySelectorAll<HTMLVideoElement>('#people video')].filter(
        (video) => video.srcObject && video.videoWidth > 0 && !video.paused,
      ).length,
  );

test('four people hold a call while the video stays in sync', async ({ web, person }) => {
  test.setTimeout(120_000);
  const names = ['Ana', 'Ben', 'Cat', 'Dan'];
  const people = await Promise.all(names.map((name) => person(name)));
  const [ana, ben, cat, dan] = people as [Person, Person, Person, Person];
  await ana.openVideo(`${web.url}/watch`);
  await ana.host();
  const invite = await ana.invite();
  await Promise.all([ben, cat, dan].map((guest) => guest.join(invite)));
  for (const each of people)
    await expect(each.party.locator('#people li:not(.empty)')).toHaveCount(4);
  await Promise.all([ben, cat, dan].map((guest) => guest.openSharedVideo()));
  await ana.control('play');

  // Joining a call never turns on the camera.
  await Promise.all(people.map((each) => each.party.locator('#call-join').click()));
  for (const each of people) {
    await expect(each.party.locator('#mic')).toHaveAttribute('aria-pressed', 'true');
    await expect(each.party.locator('#camera')).toHaveAttribute('aria-pressed', 'false');
    expect(await playingVideos(each)).toBe(0);
  }
  await Promise.all(people.map((each) => each.party.locator('#camera').click()));
  for (const each of people) await expect.poll(() => playingVideos(each)).toBe(4);

  // The fake microphone beeps, so the film gets quieter.
  await expect
    .poll(() => ben.video.evaluate(() => document.querySelector('video')?.volume))
    .toBeLessThan(0.5);
  for (const guest of [ben, cat, dan]) await expectInSync(ana, guest, false);

  await dan.party.locator('#call-leave').click();
  for (const each of [ana, ben, cat]) await expect.poll(() => playingVideos(each)).toBe(3);
  await expect.poll(() => playingVideos(dan)).toBe(0);
  await cat.close();
  for (const each of [ana, ben]) {
    await expect.poll(() => playingVideos(each), { timeout: 30_000 }).toBe(2);
  }
  await expectInSync(ana, ben, false);
});

test('explains a blocked microphone and keeps the party going', async ({ web, person }) => {
  const ana = await person('Ana', ['--deny-permission-prompts']);
  await ana.openVideo(`${web.url}/watch`);
  await ana.host();
  await ana.party.evaluate(() => {
    navigator.mediaDevices.getUserMedia = () =>
      Promise.reject(new DOMException('', 'NotAllowedError'));
  });
  await ana.party.locator('#call-join').click();
  await expect(ana.party.locator('#notice')).toContainText('blocked the microphone');
  await expect(ana.party.locator('#call-join')).toBeVisible();
});
