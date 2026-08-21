import { useRevealOnView } from '../hooks/useRevealOnView';
import styles from './OperationalSurfaces.module.css';

export const OperationalSurfaces = () => {
  const { ref: sectionRef, isVisible } = useRevealOnView<HTMLDivElement>({
    threshold: 0.52,
  });

  return (
    <section
      ref={sectionRef}
      className={`${styles.section} ${isVisible ? styles.visible : ''}`}
    >
      <div className={styles.inner}>
        <div className={styles.thesis}>
          <p>I move between</p>
          <p>building systems</p>
          <p>and breaking assumptions.</p>
        </div>

        <div className={styles.divider} aria-hidden="true" />

        <div className={styles.surfaceList}>
          <article className={styles.surfaceItem}>
            <h3>Software Engineering</h3>
            <p>
              Web software across interfaces, APIs, data models, authentication,
              integrations, business rules, automation, and the details that keep the whole system consistent.
            </p>
          </article>

          <article className={styles.surfaceItem}>
            <h3>Web Security</h3>
            <p>
              Authorized testing of web applications and APIs, from authentication and access control to session handling, data exposure, business logic, browser-server behavior, and attack paths created by the interaction between features.
            </p>
          </article>

          <article className={styles.surfaceItem}>
            <h3>Hardening & Remediation</h3>
            <p>
              Tracing findings back to the code and system behavior that caused them, then tightening validation, authorization, state handling, and tests instead of treating the symptom as the fix.
            </p>
          </article>
        </div>
      </div>
    </section>
  );
};
