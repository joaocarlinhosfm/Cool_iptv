package com.vorta.tv;

import android.content.Context;
import android.graphics.Color;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.BaseAdapter;
import android.widget.TextView;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.List;

/**
 * Adaptadores ViewHolder Broadcast Nórdico para o Sheet de Opções e Gaveta de Canais do ExoPlayerActivity.
 */
final class PlayerAdapters {

    private static final int COLOR_ACTIVE = Color.parseColor("#F59E0B");
    private static final int COLOR_NORMAL = Color.parseColor("#F5F5F7");
    private static final int BG_ACTIVE_ROW = Color.parseColor("#FF222226");

    private PlayerAdapters() {}

    static final class SheetItem {
        final String title;
        final String subtitle;
        final String badge;
        final boolean active;
        final Runnable action;

        SheetItem(String title, String subtitle, String badge, boolean active, Runnable action) {
            this.title = title;
            this.subtitle = subtitle;
            this.badge = badge;
            this.active = active;
            this.action = action;
        }
    }

    static final class SheetAdapter extends BaseAdapter {
        private final LayoutInflater inflater;
        private final List<SheetItem> items;

        SheetAdapter(Context context, List<SheetItem> items) {
            this.inflater = LayoutInflater.from(context);
            this.items = items;
        }

        private static final class Holder {
            final View dot;
            final TextView title;
            final TextView sub;
            final TextView badge;
            final TextView check;

            Holder(View row) {
                this.dot = row.findViewById(R.id.view_sheet_dot);
                this.title = row.findViewById(R.id.txt_sheet_title);
                this.sub = row.findViewById(R.id.txt_sheet_sub);
                this.badge = row.findViewById(R.id.txt_sheet_badge);
                this.check = row.findViewById(R.id.txt_sheet_check);
            }
        }

        @Override
        public int getCount() {
            return items.size();
        }

        @Override
        public Object getItem(int position) {
            return items.get(position);
        }

        @Override
        public long getItemId(int position) {
            return position;
        }

        @Override
        public View getView(int position, @Nullable View convertView, @NonNull ViewGroup parent) {
            View row = convertView;
            Holder h;
            if (row == null) {
                row = inflater.inflate(R.layout.item_sheet_row, parent, false);
                h = new Holder(row);
                row.setTag(h);
            } else {
                h = (Holder) row.getTag();
            }

            SheetItem it = items.get(position);
            row.setBackgroundResource(it.active ? R.drawable.vorta_sheet_row_active_bg : R.drawable.vorta_sheet_row_bg);
            h.dot.setVisibility(View.GONE);
            h.title.setText(it.title);
            h.title.setTextColor(COLOR_NORMAL);

            if (it.subtitle != null && !it.subtitle.isEmpty()) {
                h.sub.setText(it.subtitle);
                h.sub.setVisibility(View.VISIBLE);
            } else {
                h.sub.setVisibility(View.GONE);
            }

            if (it.badge != null && !it.badge.isEmpty()) {
                h.badge.setText(it.badge);
                h.badge.setVisibility(View.VISIBLE);
            } else {
                h.badge.setVisibility(View.GONE);
            }

            if (h.check != null) {
                h.check.setVisibility(it.active ? View.VISIBLE : View.GONE);
            }

            return row;
        }
    }

    interface DrawerDataSource {
        JSONArray getPlaylist();
        int getCurrentIndex();
    }

    static final class DrawerAdapter extends BaseAdapter {
        private final LayoutInflater inflater;
        private final DrawerDataSource source;

        DrawerAdapter(Context context, DrawerDataSource source) {
            this.inflater = LayoutInflater.from(context);
            this.source = source;
        }

        private static final class Holder {
            final TextView num;
            final TextView title;
            final TextView epg;
            final View dot;

            Holder(View row) {
                this.num = row.findViewById(R.id.txt_drawer_num);
                this.title = row.findViewById(R.id.txt_drawer_title);
                this.epg = row.findViewById(R.id.txt_drawer_epg);
                this.dot = row.findViewById(R.id.view_drawer_active_dot);
            }
        }

        @Override
        public int getCount() {
            JSONArray list = source.getPlaylist();
            return list != null ? list.length() : 0;
        }

        @Override
        public Object getItem(int position) {
            JSONArray list = source.getPlaylist();
            return list != null ? list.optJSONObject(position) : null;
        }

        @Override
        public long getItemId(int position) {
            return position;
        }

        @Override
        public View getView(int position, @Nullable View convertView, @NonNull ViewGroup parent) {
            View row = convertView;
            Holder h;
            if (row == null) {
                row = inflater.inflate(R.layout.item_drawer_channel, parent, false);
                h = new Holder(row);
                row.setTag(h);
            } else {
                h = (Holder) row.getTag();
            }

            JSONArray list = source.getPlaylist();
            JSONObject obj = list != null ? list.optJSONObject(position) : null;
            boolean itemIsVod = obj != null && obj.optBoolean("isVod", false);
            String title;
            String epg;
            if (itemIsVod) {
                String meta = obj.optString("vodMeta", "").trim();
                title = meta.isEmpty() ? ("Fonte " + (position + 1)) : ("Fonte " + (position + 1) + " · " + meta);
                epg = obj.optString("filename", obj.optString("name", "")).trim();
            } else {
                title = obj != null ? obj.optString("name", "Canal") : "Canal";
                epg = obj != null ? obj.optString("epgNow", "") : "";
            }
            boolean isCurrent = position == source.getCurrentIndex();

            h.num.setText(String.valueOf(position + 1));
            h.title.setText(title);
            h.title.setTextColor(isCurrent ? COLOR_ACTIVE : COLOR_NORMAL);

            if (!epg.isEmpty()) {
                h.epg.setText(epg);
                h.epg.setVisibility(View.VISIBLE);
            } else {
                h.epg.setVisibility(View.GONE);
            }

            h.dot.setVisibility(isCurrent ? View.VISIBLE : View.GONE);
            row.setBackgroundColor(isCurrent ? BG_ACTIVE_ROW : Color.TRANSPARENT);
            return row;
        }
    }
}
