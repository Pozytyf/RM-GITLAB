import { useTranslation } from 'react-i18next';
import { SuperAdminLayout } from '../SuperAdminLayout';
import { SystemDiagnosticPanel } from '../../components/SystemDiagnosticPanel';

export function PlatformDiagnosticPage() {
  const { t } = useTranslation();
  return (
    <SuperAdminLayout title={t('diagnostic.adminPageTitle')}>
      <SystemDiagnosticPanel mode="SUPERADMIN" />
    </SuperAdminLayout>
  );
}
