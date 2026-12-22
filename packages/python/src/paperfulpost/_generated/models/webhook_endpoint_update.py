from __future__ import annotations

from collections.abc import Mapping
from typing import Any, TypeVar, BinaryIO, TextIO, TYPE_CHECKING, Generator

from attrs import define as _attrs_define
from attrs import field as _attrs_field

from ..types import UNSET, Unset

from ..models.webhook_endpoint_update_enabled_events_item import WebhookEndpointUpdateEnabledEventsItem
from ..models.webhook_endpoint_update_payload_style import WebhookEndpointUpdatePayloadStyle
from ..types import UNSET, Unset
from typing import cast

if TYPE_CHECKING:
  from ..models.webhook_endpoint_update_metadata import WebhookEndpointUpdateMetadata





T = TypeVar("T", bound="WebhookEndpointUpdate")



@_attrs_define
class WebhookEndpointUpdate:
    """ 
        Attributes:
            url (str | Unset):
            enabled_events (list[WebhookEndpointUpdateEnabledEventsItem] | Unset): ["*"] for every event type, or a non-
                empty list of event types. An empty list is refused. Example: ['*'].
            payload_style (WebhookEndpointUpdatePayloadStyle | Unset):
            metadata (WebhookEndpointUpdateMetadata | Unset):
     """

    url: str | Unset = UNSET
    enabled_events: list[WebhookEndpointUpdateEnabledEventsItem] | Unset = UNSET
    payload_style: WebhookEndpointUpdatePayloadStyle | Unset = UNSET
    metadata: WebhookEndpointUpdateMetadata | Unset = UNSET
    additional_properties: dict[str, Any] = _attrs_field(init=False, factory=dict)





    def to_dict(self) -> dict[str, Any]:
        from ..models.webhook_endpoint_update_metadata import WebhookEndpointUpdateMetadata # noqa: PLC0415
        url = self.url

        enabled_events: list[str] | Unset = UNSET
        if not isinstance(self.enabled_events, Unset):
            enabled_events = []
            for enabled_events_item_data in self.enabled_events:
                enabled_events_item = enabled_events_item_data.value
                enabled_events.append(enabled_events_item)



        payload_style: str | Unset = UNSET
        if not isinstance(self.payload_style, Unset):
            payload_style = self.payload_style.value


        metadata: dict[str, Any] | Unset = UNSET
        if not isinstance(self.metadata, Unset):
            metadata = self.metadata.to_dict()


        field_dict: dict[str, Any] = {}
        field_dict.update(self.additional_properties)
        field_dict.update({
        })
        if url is not UNSET:
            field_dict["url"] = url
        if enabled_events is not UNSET:
            field_dict["enabled_events"] = enabled_events
        if payload_style is not UNSET:
            field_dict["payload_style"] = payload_style
        if metadata is not UNSET:
            field_dict["metadata"] = metadata

        return field_dict



    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        from ..models.webhook_endpoint_update_metadata import WebhookEndpointUpdateMetadata # noqa: PLC0415
        d = dict(src_dict)
        url = d.pop("url", UNSET)

        _enabled_events = d.pop("enabled_events", UNSET)
        enabled_events: list[WebhookEndpointUpdateEnabledEventsItem] | Unset = UNSET
        if _enabled_events is not UNSET:
            enabled_events = []
            for enabled_events_item_data in _enabled_events:
                enabled_events_item = WebhookEndpointUpdateEnabledEventsItem(enabled_events_item_data)



                enabled_events.append(enabled_events_item)


        _payload_style = d.pop("payload_style", UNSET)
        payload_style: WebhookEndpointUpdatePayloadStyle | Unset
        if isinstance(_payload_style,  Unset):
            payload_style = UNSET
        else:
            payload_style = WebhookEndpointUpdatePayloadStyle(_payload_style)




        _metadata = d.pop("metadata", UNSET)
        metadata: WebhookEndpointUpdateMetadata | Unset
        if isinstance(_metadata,  Unset):
            metadata = UNSET
        else:
            metadata = WebhookEndpointUpdateMetadata.from_dict(_metadata)




        webhook_endpoint_update = cls(
            url=url,
            enabled_events=enabled_events,
            payload_style=payload_style,
            metadata=metadata,
        )


        webhook_endpoint_update.additional_properties = d
        return webhook_endpoint_update

    @property
    def additional_keys(self) -> list[str]:
        return list(self.additional_properties.keys())

    def __getitem__(self, key: str) -> Any:
        return self.additional_properties[key]

    def __setitem__(self, key: str, value: Any) -> None:
        self.additional_properties[key] = value

    def __delitem__(self, key: str) -> None:
        del self.additional_properties[key]

    def __contains__(self, key: str) -> bool:
        return key in self.additional_properties
