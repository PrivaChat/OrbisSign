import type { AppLanguage } from '../types/orbis';

export interface TranslationBundle {
  nav: {
    dashboard: string;
    certificates: string;
    signing: string;
    history: string;
    settings: string;
  };
  dashboard: {
    welcomePrefix: string;
    overviewTitle: string;
    totalCerts: string;
    validCerts: string;
    expiringSoon: string;
    expiredCerts: string;
    quickActions: string;
    importCert: string;
    startSigning: string;
    viewCerts: string;
    signingHistory: string;
    recentActivity: string;
  };
  settings: {
    title: string;
    account: string;
    application: string;
    security: string;
    about: string;
  };
}

export const TRANSLATIONS: Record<AppLanguage, TranslationBundle> = {
  en: {
    nav: {
      dashboard: 'Dashboard',
      certificates: 'Certificates',
      signing: 'Sign IPA',
      history: 'History',
      settings: 'Settings',
    },
    dashboard: {
      welcomePrefix: 'Welcome back',
      overviewTitle: 'Certificate Overview',
      totalCerts: 'Total Certificates',
      validCerts: 'Valid',
      expiringSoon: 'Expiring Soon',
      expiredCerts: 'Expired',
      quickActions: 'Quick Actions',
      importCert: 'Import Certificate',
      startSigning: 'Start Signing',
      viewCerts: 'View Certificates',
      signingHistory: 'Signing History',
      recentActivity: 'Recent Activity',
    },
    settings: {
      title: 'Settings',
      account: 'Account',
      application: 'Application',
      security: 'Security',
      about: 'About',
    },
  },
  de: {
    nav: {
      dashboard: 'Übersicht',
      certificates: 'Zertifikate',
      signing: 'Signieren',
      history: 'Verlauf',
      settings: 'Einstellungen',
    },
    dashboard: {
      welcomePrefix: 'Willkommen zurück',
      overviewTitle: 'Zertifikatsübersicht',
      totalCerts: 'Gesamt',
      validCerts: 'Gültig',
      expiringSoon: 'Läuft bald ab',
      expiredCerts: 'Abgelaufen',
      quickActions: 'Schnellaktionen',
      importCert: 'Zertifikat importieren',
      startSigning: 'Signierung starten',
      viewCerts: 'Zertifikate ansehen',
      signingHistory: 'Signierverlauf',
      recentActivity: 'Letzte Aktivitäten',
    },
    settings: {
      title: 'Einstellungen',
      account: 'Konto',
      application: 'Anwendung',
      security: 'Sicherheit',
      about: 'Über',
    },
  },
  es: {
    nav: {
      dashboard: 'Inicio',
      certificates: 'Certificados',
      signing: 'Firmar IPA',
      history: 'Historial',
      settings: 'Ajustes',
    },
    dashboard: {
      welcomePrefix: 'Bienvenido de nuevo',
      overviewTitle: 'Resumen de certificados',
      totalCerts: 'Total',
      validCerts: 'Válidos',
      expiringSoon: 'Por expirar',
      expiredCerts: 'Expirados',
      quickActions: 'Acciones rápidas',
      importCert: 'Importar certificado',
      startSigning: 'Iniciar firma',
      viewCerts: 'Ver certificados',
      signingHistory: 'Historial de firmas',
      recentActivity: 'Actividad reciente',
    },
    settings: {
      title: 'Ajustes',
      account: 'Cuenta',
      application: 'Aplicación',
      security: 'Seguridad',
      about: 'Acerca de',
    },
  },
  fr: {
    nav: {
      dashboard: 'Accueil',
      certificates: 'Certificats',
      signing: 'Signer IPA',
      history: 'Historique',
      settings: 'Réglages',
    },
    dashboard: {
      welcomePrefix: 'Bon retour',
      overviewTitle: 'Aperçu des certificats',
      totalCerts: 'Total',
      validCerts: 'Valides',
      expiringSoon: 'Expire bientôt',
      expiredCerts: 'Expirés',
      quickActions: 'Actions rapides',
      importCert: 'Importer un certificat',
      startSigning: 'Démarrer la signature',
      viewCerts: 'Voir les certificats',
      signingHistory: 'Historique de signature',
      recentActivity: 'Activité récente',
    },
    settings: {
      title: 'Réglages',
      account: 'Compte',
      application: 'Application',
      security: 'Sécurité',
      about: 'À propos',
    },
  },
  ja: {
    nav: {
      dashboard: 'ホーム',
      certificates: '証明書',
      signing: 'IPA署名',
      history: '履歴',
      settings: '設定',
    },
    dashboard: {
      welcomePrefix: 'おかえりなさい',
      overviewTitle: '証明書概要',
      totalCerts: '合計',
      validCerts: '有効',
      expiringSoon: '期限間近',
      expiredCerts: '期限切れ',
      quickActions: 'クイックアクション',
      importCert: '証明書をインポート',
      startSigning: '署名を開始',
      viewCerts: '証明書一覧',
      signingHistory: '署名履歴',
      recentActivity: '最近のアクティビティ',
    },
    settings: {
      title: '設定',
      account: 'アカウント',
      application: 'アプリ',
      security: 'セキュリティ',
      about: '情報',
    },
  },
};
