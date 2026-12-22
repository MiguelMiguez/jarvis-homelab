import { Banner } from '../../../components/Banner';

interface UnavailableNoticeProps {
  /** Section name, e.g. "GPU". */
  subject: string;
  reason?: string;
}

/** Shown instead of data when a status section reports available=false (data is never invented). */
export const UnavailableNotice = ({ subject, reason }: UnavailableNoticeProps) => (
  <Banner variant="info" title={`${subject}: sin datos`}>
    {reason ?? 'La fuente no está disponible o no está configurada.'}
  </Banner>
);
