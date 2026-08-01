// Native action implementation. This file is scaffolded once and is safe to edit.
package app.generated

import android.util.Log

class DashboardActionsImpl : DashboardActions {
    override fun openShowcase() {
        Log.d("OscarUI", "Dashboard.openShowcase")
    }

    override fun selectProject() {
        Log.d("OscarUI", "Dashboard.selectProject")
    }

    override fun addToQueue() {
        Log.d("OscarUI", "Dashboard.addToQueue")
    }

    override fun toggleNotice() {
        Log.d("OscarUI", "Dashboard.toggleNotice")
    }

    override fun finishQueued() {
        Log.d("OscarUI", "Dashboard.finishQueued")
    }

    override fun dropQueued() {
        Log.d("OscarUI", "Dashboard.dropQueued")
    }
}
