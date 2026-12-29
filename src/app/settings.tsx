import { Bar, go } from './ui';
import { VersionCheck } from './update';

export const Settings = () => (
  <main class="screen">
    <Bar title="Settings" />
    <VersionCheck />
    <section class="stack">
      <h2>Phone test</h2>
      <p class="soft">See how fast this phone writes music down, or try the app with a simulated piano.</p>
      <button class="btn" onClick={() => go('/phone')}>Open the phone test</button>
    </section>
  </main>
);
