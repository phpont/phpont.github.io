import { useRevealOnView } from '../hooks/useRevealOnView';
import styles from './SelectedEvidence.module.css';

export const SelectedEvidence = () => {
  const { ref: sectionRef, isVisible } = useRevealOnView<HTMLDivElement>({
    threshold: 0.52,
  });

  return (
    <section
      ref={sectionRef}
      className={`${styles.section} ${isVisible ? styles.visible : ''}`}
    >
      <div className={styles.inner}>
        <header className={styles.header}>
          <h2>
            <span>What the work</span>
            <span>looks like.</span>
          </h2>
        </header>

        <div className={styles.evidenceList}>
          <article className={styles.evidenceItem}>
            <span className={styles.index}>01</span>
            <h3>Production Software</h3>
            <p>
              Business software with interconnected permissions, inventory, financial
              rules, integrations, reporting, and workflows where a change in one area can affect several others.
            </p>
          </article>

          <article className={styles.evidenceItem}>
            <span className={styles.index}>02</span>
            <h3>Security Research</h3>
            <p>
              Authorized web security testing built around understanding application behavior,
              questioning trust assumptions, reproducing flaws, proving impact safely, and
              documenting enough for someone else to verify the result.
            </p>
          </article>

          <article className={styles.evidenceItem}>
            <span className={styles.index}>03</span>
            <h3>Investigation & Tooling</h3>
            <p>
              Small tools, scripts, captures, and repeatable test setups for inspecting
              requests, comparing behavior, reproducing edge cases, and separating actual findings from noise.
            </p>
          </article>
        </div>
      </div>
    </section>
  );
};
