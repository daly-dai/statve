import type {
  BuiltinBrandDto,
  ConfiguredEntryDto,
} from "@/app/services/models/types";
import { ChevronDownIcon } from "@/app/components/ui/icons";
import styles from "./models-add-dialog.module.css";

/** 「添加模型」里的供应商下拉；编辑时只读显示当前供应商 */
export function ProviderSelect(props: {
  editing: ConfiguredEntryDto | null;
  brand: BuiltinBrandDto | undefined;
  brands: BuiltinBrandDto[];
  brandKey: string;
  menuOpen: boolean;
  onToggleMenu: () => void;
  onChoose: (key: string) => void;
}) {
  const { editing, brand, brands, brandKey, menuOpen, onToggleMenu, onChoose } =
    props;
  if (editing) {
    return (
      <div className={styles.providerStatic}>
        {brand?.label ?? editing.name}
      </div>
    );
  }
  return (
    <div className={styles.providerWrap}>
      <button
        type="button"
        className={styles.providerTrigger}
        aria-haspopup="listbox"
        aria-expanded={menuOpen}
        onClick={onToggleMenu}
      >
        <span className={styles.brandGlyph} aria-hidden="true">
          {brand?.icon ?? "?"}
        </span>
        <span className={styles.providerName}>
          {brand?.label ?? "选择供应商"}
        </span>
        <ChevronDownIcon size={12} />
      </button>
      {menuOpen ? (
        <div className={styles.providerMenu} role="listbox" aria-label="供应商">
          {brands.map((item) => (
            <button
              key={item.key}
              type="button"
              role="option"
              aria-selected={brandKey === item.key}
              className={styles.menuItem}
              onClick={() => onChoose(item.key)}
            >
              <span className={styles.brandGlyph} aria-hidden="true">
                {item.icon}
              </span>
              <span>{item.label}</span>
              {item.hint ? (
                <span className={styles.menuHint}>{item.hint}</span>
              ) : null}
              {brandKey === item.key ? (
                <span className={styles.menuCheck}>✓</span>
              ) : null}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
