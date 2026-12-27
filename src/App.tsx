import { HashRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { AuthProvider, useAuth } from './auth/AuthProvider'
import { isSupabaseConfigured } from './lib/supabase'
import { ForgotPasswordPage, LoginPage, ResetPasswordPage, SetupNeededPage } from './pages/AuthPages'
import { StockPage } from './pages/StockPage'
import { useParams, useSearchParams } from 'react-router-dom'
import { PromoPage } from './pages/PromoPage'
import { PromoEditPage } from './pages/PromoEditPage'
import { ProductImagesPage } from './pages/ProductImagesPage'
import { TabBar } from './components/TabBar'
import { HomePage } from './pages/HomePage'
import { SurveyFormPage } from './pages/SurveyFormPage'
import { SurveyDetailPage } from './pages/SurveyDetailPage'
import { ToastProvider } from './components/Toast'
import { UpdateBanner } from './components/UpdateBanner'
import { ConflictsPage } from './pages/ConflictsPage'
import { AreaPage } from './pages/AreaPage'
import { ReportPage } from './pages/ReportPage'
import { FieldPage } from './pages/FieldPage'
import { SimPage } from './pages/SimPage'
import { SettingsPage } from './pages/SettingsPage'
import { CatalogPage } from './pages/CatalogPage'
import { CatalogProductPage } from './pages/CatalogProductPage'
import { MultiSplitPage } from './pages/MultiSplitPage'
import { startCatalogSync } from './catalog/catalogSync'
import { useEffect } from 'react'
import { startSync } from './sync/engine'

/** 換頁時回到頁面頂端 */
function ScrollToTop() {
  const { pathname } = useLocation()
  useEffect(() => {
    window.scrollTo(0, 0)
  }, [pathname])
  return null
}

function AppRoutes() {
  const { loading, session, recovery } = useAuth()
  const { pathname } = useLocation() // 換頁淡入用（HashRouter 的路徑，不是 window.location）
  const userId = session?.user.id
  useEffect(() => (userId ? startSync(userId) : undefined), [userId])
  useEffect(() => (userId ? startCatalogSync() : undefined), [userId])
  if (loading)
    return <div className="flex min-h-dvh items-center justify-center text-sub">載入中…</div>

  if (recovery) return <ResetPasswordPage />

  if (!session)
    return (
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/forgot" element={<ForgotPasswordPage />} />
        <Route path="*" element={<Navigate to="/login" replace />} />
      </Routes>
    )

  return (
    <>
    <div key={pathname} className="hsp-page">
    <Routes>
      <Route path="/" element={<HomePage />} />
      <Route path="/survey/new" element={<SurveyFormPage />} />
      <Route path="/survey/:id" element={<SurveyDetailPage />} />
      <Route path="/survey/:id/edit" element={<SurveyFormPage />} />
      <Route path="/survey/:id/area/:areaId" element={<AreaPage />} />
      <Route path="/survey/:id/report" element={<ReportPage />} />
      <Route path="/survey/:id/field/:tpl" element={<FieldPage />} />
      <Route path="/survey/:id/sim/:tpl" element={<SimPage />} />
      <Route path="/conflicts" element={<ConflictsPage />} />
      <Route path="/settings" element={<SettingsPage />} />
      <Route path="/catalog" element={<CatalogPage />} />
      <Route path="/stock" element={<StockPage />} />
      {/* 到貨判斷已合進貨況頁：舊網址轉過去 */}
      <Route path="/stock/risk" element={<RiskRedirect />} />
      <Route path="/stock/risk/:model" element={<RiskRedirect />} />
      <Route path="/catalog/multi-split" element={<MultiSplitPage />} />
      <Route path="/catalog/promo/new" element={<PromoEditPage />} />
      <Route path="/catalog/promo/:pid" element={<PromoPage />} />
      <Route path="/catalog/promo/:pid/edit" element={<PromoEditPage />} />
      <Route path="/catalog/:productId" element={<CatalogProductPage />} />
      <Route path="/catalog/:productId/images" element={<ProductImagesPage />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
    </div>
    <TabBar />
    </>
  )
}

export default function App() {
  if (!isSupabaseConfigured) return <SetupNeededPage />
  return (
    <AuthProvider>
      <ToastProvider>
        <UpdateBanner />
        <HashRouter>
          <ScrollToTop />
          <AppRoutes />
        </HashRouter>
      </ToastProvider>
    </AuthProvider>
  )
}

/** 舊的到貨判斷網址 → 貨況頁（清單：只看缺貨；型號：直接打開那一張） */
function RiskRedirect() {
  const { model } = useParams()
  const [sp] = useSearchParams()
  const n = new URLSearchParams()
  if (model) n.set('m', model)
  else n.set('f', 'short')
  const ch = sp.get('ch')
  if (ch) n.set('ch', ch)
  return <Navigate to={`/stock?${n.toString()}`} replace />
}
