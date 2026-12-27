import { useState } from 'react'

import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import { FingerprintAdminDialog } from './fingerprint-admin-dialog'
import { FingerprintGallery } from './fingerprint-gallery'

export function FingerprintTestSection() {
  const currentUser = useAuthStore((state) => state.auth.user)
  const isAdmin = (currentUser?.role ?? 0) >= ROLE.ADMIN
  const [adminOpen, setAdminOpen] = useState(false)

  // 指纹测试对所有人直接展示只读结果；不区分测试区与展示区，也不区分个人与全站。
  // 只有管理员 / Root 可以通过「管理」入口发起测试和删除记录。
  return (
    <>
      <FingerprintGallery
        onOpenAdmin={isAdmin ? () => setAdminOpen(true) : undefined}
      />
      {isAdmin ? (
        <FingerprintAdminDialog open={adminOpen} onOpenChange={setAdminOpen} />
      ) : null}
    </>
  )
}
