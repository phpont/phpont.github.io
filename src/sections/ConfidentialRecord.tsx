import { useRevealOnView } from '../hooks/useRevealOnView';
import styles from './ConfidentialRecord.module.css';

export const ConfidentialRecord = () => {
  const { ref: sectionRef, isVisible } = useRevealOnView<HTMLDivElement>({
    threshold: 0.54,
  });

  return (
    <section
      ref={sectionRef}
      className={`${styles.section} ${isVisible ? styles.visible : ''}`}
    >
      <div className={styles.inner}>
        <div className={styles.statement}>
          <header className={styles.header}>
            <h2>
              <span>Some work stays</span>
              <span>off this site.</span>
            </h2>
          </header>
          <p className={styles.lead}>
            Client software, internal architecture, and undisclosed security findings do
            not belong in a public portfolio. I describe the kind of work I do without
            publishing details that would identify private systems or interfere with a
            disclosure process.
          </p>
        </div>

        <div className={styles.recordRail}>
          <article className={styles.recordItem}>
            <span className={styles.index}>01</span>
            <div className={styles.recordCopy}>
              <h3>Client Work</h3>
              <p>Private codebases, internal workflows, architecture, and operational details stay private.</p>
            </div>
          </article>

          <article className={styles.recordItem}>
            <span className={styles.index}>02</span>
            <div className={styles.recordCopy}>
              <h3>Security Findings</h3>
              <p>Undisclosed vulnerabilities and supporting evidence remain within the authorized reporting channel.</p>
            </div>
          </article>

          <article className={styles.recordItem}>
            <span className={styles.index}>03</span>
            <div className={styles.recordCopy}>
              <h3>Public Research</h3>
              <p>Anything published is separated from client data, private targets, and active disclosure.</p>
            </div>
          </article>

          <article className={styles.recordItem}>
            <span className={styles.index}>04</span>
            <div className={styles.recordCopy}>
              <h3>Reproducibility</h3>
              <p>When technical details can be shared, I include enough context for someone else to check the reasoning.</p>
            </div>
          </article>
        </div>
      </div>
    </section>
  );
};
