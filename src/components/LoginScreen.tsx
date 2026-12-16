import React, { useState } from 'react';
import { Watch, ShieldCheck, ArrowRight, Mail } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';

export function LoginScreen() {
  const { signInWithGoogle, signInEmail, authError, connection } = useAuth();
  const [showEmailForm, setShowEmailForm] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);

  const handleGoogle = async () => {
    setBusy(true);
    await signInWithGoogle();
    setBusy(false);
  };

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    await signInEmail(email, password);
    setBusy(false);
  };

  return (
    <div className="min-h-screen grid lg:grid-cols-2 bg-[#F5F3EE] dark:bg-[#101014] text-[#101014] dark:text-[#F5F3EE]">
      {/* Left: Editorial Boutique Visual */}
      <div className="relative hidden lg:flex flex-col justify-between overflow-hidden bg-[#101014] p-12 text-[#F5F3EE]">
        <img
          src="/src/assets/images/boutique_showcase_hero_1797326463030.jpg"
          alt="Luxury Watch Boutique Salon"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover opacity-55"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-[#101014] via-[#101014]/55 to-[#101014]/35" />

        <div className="relative z-10 flex items-center gap-3">
          <div className="w-10 h-10 rounded-lg border border-[#C9A45C]/50 bg-[#101014]/80 flex items-center justify-center text-[#C9A45C]">
            <Watch className="w-5 h-5" />
          </div>
          <span className="font-display text-2xl font-semibold tracking-wide text-[#F5F3EE]">
            LUXURY WATCH
          </span>
        </div>

        <div className="relative z-10 max-w-lg space-y-5">
          <p className="text-xs tracking-widest text-[#C9A45C] font-medium">
            POS &amp; BUSINESS MANAGEMENT SYSTEM
          </p>
          <h1 className="font-display text-4xl xl:text-5xl font-semibold leading-tight text-[#F5F3EE]">
            ระบบบริหารจัดการร้านนาฬิกาหรู ขายส่ง และคลังสินค้าครบวงจร
          </h1>
          <p className="text-sm text-[#F5F3EE]/80 leading-relaxed">
            เชื่อมต่อฐานข้อมูลกลาง Cloud Firestore แบบ Real-time รองรับราคาขายเฉพาะลูกค้า (Customer Price Matrix), การตัดสต๊อกแบบ Atomic Transaction, การส่งมอบบางส่วน และนำเข้าข้อมูลจาก Excel
          </p>
        </div>

        <div className="relative z-10 flex items-center gap-6 text-xs text-[#F5F3EE]/70 border-t border-white/15 pt-5">
          <span>Cloud Firestore Secured</span>
          <span>·</span>
          <span>Satang Precision Accounting</span>
          <span>·</span>
          <span>RBAC Access Control</span>
        </div>
      </div>

      {/* Right: Sign-In Form */}
      <div className="flex items-center justify-center p-6 sm:p-12">
        <div className="w-full max-w-md space-y-8 bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10 rounded-xl p-8 shadow-sm">
          <div className="space-y-2">
            <div className="flex items-center gap-2.5 lg:hidden mb-4">
              <Watch className="w-6 h-6 text-[#C9A45C]" />
              <span className="font-display text-2xl font-semibold">LUXURY WATCH</span>
            </div>
            <h2 className="font-display text-3xl font-semibold text-[#101014] dark:text-[#F5F3EE]">
              เข้าสู่ระบบบริหารร้าน
            </h2>
            <p className="text-sm text-[#24262C]/70 dark:text-[#F5F3EE]/65">
              ยืนยันตัวตนด้วยบัญชีผู้ใช้งานที่ได้รับอนุญาตเพื่อเข้าถึงข้อมูลจริงจาก Firebase
            </p>
          </div>

          {authError && (
            <div className="p-3.5 rounded-lg bg-[#DC2626]/10 border border-[#DC2626]/30 text-xs text-[#DC2626] leading-relaxed">
              {authError}
            </div>
          )}

          <div className="space-y-4">
            <button
              type="button"
              onClick={handleGoogle}
              disabled={busy}
              className="w-full flex items-center justify-center gap-3 px-5 py-3.5 rounded-lg bg-[#101014] dark:bg-[#C9A45C] text-[#F5F3EE] dark:text-[#101014] font-medium text-sm hover:opacity-90 transition-opacity cursor-pointer disabled:opacity-50"
            >
              <ShieldCheck className="w-4 h-4" />
              <span>{busy ? 'กำลังเชื่อมต่อ...' : 'เข้าสู่ระบบด้วย Google'}</span>
              <ArrowRight className="w-4 h-4 ml-auto" />
            </button>

            <div className="relative flex items-center py-1">
              <div className="flex-grow border-t border-[#101014]/10 dark:border-white/10" />
              <button
                type="button"
                onClick={() => setShowEmailForm(!showEmailForm)}
                className="px-3 text-xs text-[#24262C]/60 dark:text-[#F5F3EE]/60 hover:text-[#C9A45C] cursor-pointer"
              >
                {showEmailForm ? 'ซ่อนฟอร์มอีเมล' : 'หรือเข้าสู่ระบบด้วยอีเมล'}
              </button>
              <div className="flex-grow border-t border-[#101014]/10 dark:border-white/10" />
            </div>

            {showEmailForm && (
              <form onSubmit={handleEmailSubmit} className="space-y-3.5">
                <div>
                  <label className="block text-xs font-medium mb-1.5">อีเมล</label>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="staff@luxurywatch.co.th"
                    className="w-full px-3.5 py-2.5 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent text-sm focus:outline-none focus:border-[#C9A45C]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1.5">รหัสผ่าน</label>
                  <input
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full px-3.5 py-2.5 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent text-sm focus:outline-none focus:border-[#C9A45C]"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg border border-[#101014]/20 dark:border-white/20 text-sm font-medium hover:bg-[#101014]/5 dark:hover:bg-white/5 cursor-pointer"
                >
                  <Mail className="w-4 h-4" />
                  <span>เข้าสู่ระบบด้วยอีเมลและรหัสผ่าน</span>
                </button>
              </form>
            )}
          </div>

          <div className="pt-4 border-t border-[#101014]/10 dark:border-white/10 flex items-center justify-between text-xs text-[#24262C]/60 dark:text-[#F5F3EE]/55">
            <span>สถานะฐานข้อมูล: {connection?.firestoreReachable ? 'เชื่อมต่อเซิร์ฟเวอร์แล้ว' : 'กำลังตรวจสอบ...'}</span>
            <span>Asia/Bangkok</span>
          </div>
        </div>
      </div>
    </div>
  );
}
