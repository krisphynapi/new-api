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
import {
  Banknote,
  Bitcoin,
  CircleDollarSign,
  Coins,
  CreditCard,
  Globe,
  Landmark,
  QrCode,
  ReceiptText,
  ShieldCheck,
  Smartphone,
  Wallet,
} from 'lucide-react'
import type { ComponentType, SVGProps } from 'react'

import { IconAlipay, IconStripe, IconWeChat } from '@/assets/brand-icons'

type SvgIconComponent = ComponentType<
  SVGProps<SVGSVGElement> & { title?: string }
>

// Curated payment icons replace the 31 full react-icons packs that used to be
// pulled into the build. Legacy react-icons names stay accepted as aliases so
// already-saved payment method settings keep rendering.
const PAYMENT_ICONS: Record<string, SvgIconComponent> = {
  SiAlipay: IconAlipay,
  FaAlipay: IconAlipay,
  SiWechat: IconWeChat,
  SiWeChat: IconWeChat,
  FaWeixin: IconWeChat,
  FaWechat: IconWeChat,
  SiStripe: IconStripe,
  FaStripe: IconStripe,
  FaStripeS: IconStripe,
  LuCreditCard: CreditCard,
  FaCreditCard: CreditCard,
  FaCcVisa: CreditCard,
  FaCcMastercard: CreditCard,
  FaCcAmex: CreditCard,
  LuWallet: Wallet,
  FaWallet: Wallet,
  FaPaypal: Wallet,
  SiPaypal: Wallet,
  FaCcPaypal: Wallet,
  FaBitcoin: Bitcoin,
  SiBitcoin: Bitcoin,
  FaEthereum: Coins,
  SiEthereum: Coins,
  FaCoins: Coins,
  LuCoins: Coins,
  FaUniversity: Landmark,
  FaBank: Landmark,
  LuLandmark: Landmark,
  FaQrcode: QrCode,
  LuQrCode: QrCode,
  FaMobileAlt: Smartphone,
  LuSmartphone: Smartphone,
  FaApplePay: Smartphone,
  FaGooglePay: Smartphone,
  FaGlobe: Globe,
  LuGlobe: Globe,
  FaReceipt: ReceiptText,
  LuReceipt: ReceiptText,
  FaShieldAlt: ShieldCheck,
  LuShieldCheck: ShieldCheck,
  FaMoneyBill: Banknote,
  LuBanknote: Banknote,
  FaDollarSign: CircleDollarSign,
  FaYenSign: CircleDollarSign,
  FaEuroSign: CircleDollarSign,
  LuCircleDollarSign: CircleDollarSign,
}

type ReactIconByNameProps = SVGProps<SVGSVGElement> & {
  name?: string | null
  title?: string
}

export function ReactIconByName({ name, ...props }: ReactIconByNameProps) {
  const iconName = name?.trim()
  const Icon = iconName ? PAYMENT_ICONS[iconName] : undefined
  if (!Icon) return null
  return <Icon {...props} />
}
