import { useTranslation } from 'react-i18next';
import { RestaurantLayout } from '../RestaurantLayout';
import { SystemDiagnosticPanel } from '../../components/SystemDiagnosticPanel';

export function RestaurantDiagnosticPage() {
  const { t } = useTranslation();
  return (
    <RestaurantLayout title={t('diagnostic.ownerPageTitle')}>
      <SystemDiagnosticPanel mode="OWNER" />
    </RestaurantLayout>
  );
}
