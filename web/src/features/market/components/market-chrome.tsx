/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { Link, useLocation } from '@tanstack/react-router'
import { useEffect } from 'react'
import type { ReactNode } from 'react'

import { useAuthStore } from '@/stores/auth-store'

import '../market-white.css'
import { clover } from '../format'

const SHOP_URL = 'http://38.244.15.18:18121'

export function MarketChrome(props: { children: ReactNode }) {
  const location = useLocation()
  const user = useAuthStore((state) => state.auth.user)
  const onMarketHome =
    location.pathname === '/market' || location.pathname === '/market/'
  const initial = (user?.display_name || user?.username || 'K')
    .trim()
    .charAt(0)
    .toUpperCase()

  useEffect(() => {
    const previous = document.title
    document.title = 'Krisphyn Market · 数字商品市场'
    return () => {
      document.title = previous
    }
  }, [])

  return (
    <div className='mw-market-shell'>
      <header className='mw-market-header'>
        <div className='mw-market-wrap mw-market-header-inner'>
          <Link to='/market' className='mw-market-brand'>
            <span className='mw-market-mark'>K</span>
            <span className='mw-market-brand-name'>Krisphyn</span>
            <span className='mw-market-brand-sub'>MARKET</span>
          </Link>

          <nav className='mw-market-nav' aria-label='Market navigation'>
            <Link
              to='/market'
              className={onMarketHome ? 'is-active' : undefined}
            >
              商品市场
            </Link>
            <a href='/dashboard/overview'>控制台</a>
            <a href={SHOP_URL} target='_blank' rel='noopener noreferrer'>
              独立商城 ↗
            </a>
          </nav>

          <div className='mw-market-account'>
            <div className='mw-market-wallet'>
              <span>共享余额</span>
              <strong>{clover(user?.quota)}</strong>
            </div>
            <span className='mw-market-avatar' aria-hidden='true'>
              {initial}
            </span>
            <span className='mw-market-username'>
              {user?.display_name || user?.username || 'Krisphyn'}
            </span>
          </div>
        </div>
      </header>

      <main className='mw-market-main'>
        <div className='mw-market-wrap'>{props.children}</div>
      </main>

      <footer className='mw-market-footer'>
        <div className='mw-market-wrap mw-market-footer-inner'>
          <span>© 2026 Krisphyn Market</span>
          <span>共享余额 · 官方自营 · 用户好物</span>
        </div>
      </footer>
    </div>
  )
}